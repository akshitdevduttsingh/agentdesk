import { generateText, isStepCount, type LanguageModel, type ModelMessage } from "ai";
import { agents, approvals, db, desc, eq, runs, steps, tasks } from "@agentdesk/db";
import type { RunEvent } from "@agentdesk/shared";
import { makeTools } from "./tools";
import { toolPolicy } from "./policy";

// What a run needs from the outside world. It is passed IN (dependency
// injection): production gives it Gemini + Redis, tests give it a fake model
// and a fake publish. Nothing in this file knows which one it got.
export type RunDeps = {
  model: (modelId: string) => LanguageModel;
  publish: (event: RunEvent, workspaceId?: string) => Promise<void>;
};

// One job = one call. The same function handles a fresh run AND a resumed
// one: it always continues from whatever conversation is saved on the run.
export async function runAgent(runId: string, deps: RunDeps) {
  console.log(`[worker] picked up run ${runId}`);

  // Everything the run needs, in ONE query. leftJoin on agents: the agent
  // may have been deleted (agent_id set null).
  const [row] = await db
    .select({
      model: runs.model,
      messages: runs.messages,
      startedAt: runs.startedAt,
      totalTokens: runs.totalTokens,
      taskId: runs.taskId,
      workspaceId: tasks.workspaceId,
      title: tasks.title,
      description: tasks.description,
      systemPrompt: agents.systemPrompt,
      agentTools: agents.tools,
      riskyTools: agents.riskyTools,
    })
    .from(runs)
    .innerJoin(tasks, eq(tasks.id, runs.taskId))
    .leftJoin(agents, eq(agents.id, runs.agentId))
    .where(eq(runs.id, runId));
  if (!row) throw new Error(`Run ${runId} not found`);

  // On a resume, keep the ORIGINAL start time.
  await db
    .update(runs)
    .set({ status: "running", startedAt: row.startedAt ?? new Date() })
    .where(eq(runs.id, runId));
  await deps.publish({ type: "status", runId, status: "running" }, row.workspaceId);

  // Fresh run: start the conversation from the task. Resumed run: continue
  // the saved conversation (it already ends with the human's decision).
  const prompt = row.description ? `${row.title}\n\n${row.description}` : row.title;
  const messages: ModelMessage[] =
    (row.messages as ModelMessage[] | null) ?? [{ role: "user", content: prompt }];

  // Which tools this agent may use, and which need a human: see policy.ts.
  const allTools = makeTools({ workspaceId: row.workspaceId });
  const policy = toolPolicy(
    { tools: row.agentTools, riskyTools: row.riskyTools },
    Object.keys(allTools),
  );
  const tools = Object.fromEntries(
    Object.entries(allTools).filter(([name]) => policy.allowed.includes(name)),
  );
  // The gate: every risky tool the agent has must wait for a human "yes".
  const toolApproval = Object.fromEntries(
    policy.needsApproval.map((name) => [name, "user-approval" as const]),
  );

  // Continue numbering after the steps saved before a pause.
  const [last] = await db
    .select({ seq: steps.seq })
    .from(steps)
    .where(eq(steps.runId, runId))
    .orderBy(desc(steps.seq))
    .limit(1);
  let seq = last?.seq ?? 0;

  // Save trace rows (with the next seq numbers), then tell the browser.
  async function saveSteps(
    rows: {
      type: "tool_call" | "tool_result" | "message" | "approval_request";
      payload: Record<string, unknown>;
    }[],
    tokens = 0,
  ) {
    if (rows.length === 0) return;
    await db.insert(steps).values(
      rows.map((r, i) => ({
        runId,
        seq: ++seq,
        type: r.type,
        payload: r.payload,
        tokens: i === 0 ? tokens : 0, // count a turn's tokens once
      })),
    );
    console.log(`[worker] step: ${rows.map((r) => r.type).join(", ")}`);
    await deps.publish({ type: "step", runId, seq });
  }

  const result = await generateText({
    model: deps.model(row.model),
    instructions:
      row.systemPrompt ||
      "You are a helpful agent. Use your tools to find facts before answering.",
    messages,
    tools,
    toolApproval,
    stopWhen: isStepCount(8), // hard cap: never loop forever, never burn the quota

    // After EACH loop turn: save what happened, as it happens.
    onStepEnd: async (step) => {
      await saveSteps(
        [
          ...step.toolCalls.map((call) => ({
            type: "tool_call" as const,
            payload: { toolName: call.toolName, input: call.input },
          })),
          ...step.toolResults.map((res) => ({
            type: "tool_result" as const,
            payload: { toolName: res.toolName, output: res.output },
          })),
          ...(step.text ? [{ type: "message" as const, payload: { text: step.text } }] : []),
        ],
        step.usage.totalTokens ?? 0,
      );
    },

    // An APPROVED risky tool runs at the start of the resumed call, before
    // any loop turn, so onStepEnd never sees it. Save its result here.
    onToolExecutionEnd: async ({ toolCall, toolOutput }) => {
      if (!policy.needsApproval.includes(toolCall.toolName)) return;
      await saveSteps([
        {
          type: "tool_result",
          payload:
            toolOutput.type === "tool-result"
              ? { toolName: toolCall.toolName, output: toolOutput.output }
              : { toolName: toolCall.toolName, error: String(toolOutput.error) },
        },
      ]);
    },
  });

  const tokens = row.totalTokens + (result.usage.totalTokens ?? 0); // add to earlier parts
  const allMessages = [...messages, ...result.response.messages];

  // Did the loop stop because a risky tool is waiting for a human?
  const requests = result.content.flatMap((part) =>
    part.type === "tool-approval-request" && !part.isAutomatic ? [part] : [],
  );

  if (requests.length > 0) {
    // PAUSE: save everything needed to continue later, then END the job.
    // The worker is free for other runs while the human decides.
    await saveSteps(
      requests.map((r) => ({
        type: "approval_request" as const,
        payload: { toolName: r.toolCall.toolName, input: r.toolCall.input },
      })),
    );
    await db.transaction(async (tx) => {
      await tx.insert(approvals).values(
        requests.map((r) => ({
          runId,
          approvalId: r.approvalId,
          toolCallId: r.toolCall.toolCallId,
          toolName: r.toolCall.toolName,
          input: r.toolCall.input as Record<string, unknown>,
        })),
      );
      await tx
        .update(runs)
        .set({ status: "awaiting_approval", messages: allMessages, totalTokens: tokens })
        .where(eq(runs.id, runId));
      await tx.update(tasks).set({ status: "needs_approval" }).where(eq(tasks.id, row.taskId));
    });
    await deps.publish({ type: "status", runId, status: "awaiting_approval" }, row.workspaceId);
    console.log(`[worker] run ${runId} paused for approval`);
    return;
  }

  // DONE: finish the run and move the task to Done, together.
  await db.transaction(async (tx) => {
    await tx
      .update(runs)
      .set({ status: "succeeded", messages: allMessages, totalTokens: tokens, endedAt: new Date() })
      .where(eq(runs.id, runId));
    await tx.update(tasks).set({ status: "done" }).where(eq(tasks.id, row.taskId));
  });
  await deps.publish({ type: "status", runId, status: "succeeded" }, row.workspaceId);
  console.log(`[worker] finished run ${runId}`);
}
