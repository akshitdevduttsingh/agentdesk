import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { generateText, isStepCount } from "ai";
import { google } from "@ai-sdk/google";
import { agents, db, eq, runs, steps, tasks } from "@agentdesk/db";
import { RUN_QUEUE, runChannel, type RunEvent, type RunJobData } from "@agentdesk/shared";
import { tools } from "./tools";
import { startSweeper } from "./sweeper";

const url = process.env.REDIS_URL;
if (!url) throw new Error("REDIS_URL is not set");
// A separate connection for publishing live-trace events.
const publisher = new Redis(url);

// Publish AFTER the DB write: the event means "go re-read", so the data
// must already be there when the browser re-reads.
async function publish(event: RunEvent) {
  await publisher.publish(runChannel(event.runId), JSON.stringify(event));
}

const worker = new Worker<RunJobData>(
  RUN_QUEUE,
  async (job) => {
    const { runId } = job.data;
    console.log(`[worker] picked up run ${runId}`);

    // Load everything the run needs, in ONE query, from the source of truth.
    // leftJoin on agents: the agent may have been deleted (agent_id set null).
    const [row] = await db
      .select({
        model: runs.model,
        taskId: runs.taskId,
        title: tasks.title,
        description: tasks.description,
        systemPrompt: agents.systemPrompt,
      })
      .from(runs)
      .innerJoin(tasks, eq(tasks.id, runs.taskId))
      .leftJoin(agents, eq(agents.id, runs.agentId))
      .where(eq(runs.id, runId));
    if (!row) throw new Error(`Run ${runId} not found`);

    await db
      .update(runs)
      .set({ status: "running", startedAt: new Date() })
      .where(eq(runs.id, runId));
    await publish({ type: "status", runId, status: "running" });
    // The agent loop. The SDK calls the model, runs any tools it asks for,
    // feeds the results back, and repeats until the model stops asking
    // (or we hit the step limit).
    let seq = 0; // step number within this run: 1, 2, 3...
    const result = await generateText({
      model: google(row.model),
      instructions:
        row.systemPrompt ||
        "You are a helpful agent. Use your tools to find facts before answering.",
      prompt: row.description ? `${row.title}\n\n${row.description}` : row.title,
      tools,
      stopWhen: isStepCount(8), // hard cap: never loop forever, never burn the quota

      // Runs after EACH loop turn. We save the trace as it happens, not at the
      // end, so a crash halfway still leaves every step up to that point.
      onStepEnd: async (step) => {
        const rows = [
          ...step.toolCalls.map((call) => ({
            type: "tool_call" as const,
            payload: { toolName: call.toolName, input: call.input },
          })),
          ...step.toolResults.map((res) => ({
            type: "tool_result" as const,
            payload: { toolName: res.toolName, output: res.output },
          })),
          ...(step.text ? [{ type: "message" as const, payload: { text: step.text } }] : []),
        ];
        if (rows.length === 0) return;

        const stepTokens = step.usage.totalTokens ?? 0;
        await db.insert(steps).values(
          rows.map((r, i) => ({
            runId,
            seq: ++seq,
            type: r.type,
            payload: r.payload,
            tokens: i === 0 ? stepTokens : 0, // count a turn's tokens once
          })),
        );
        console.log(`[worker] step: ${rows.map((r) => r.type).join(", ")}`);
        await publish({ type: "step", runId, seq });
      },
    });
    const tokens = result.usage.totalTokens ?? 0; // ALL turns, not just the last
    console.log(`[worker] model answered after ${result.steps.length} turns (${tokens} tokens)`);

    // Finish the run and move the task to Done, together.
    await db.transaction(async (tx) => {
      await tx
        .update(runs)
        .set({ status: "succeeded", totalTokens: tokens, endedAt: new Date() })
        .where(eq(runs.id, runId));
      await tx.update(tasks).set({ status: "done" }).where(eq(tasks.id, row.taskId));
    });
    await publish({ type: "status", runId, status: "succeeded" });
    console.log(`[worker] finished run ${runId}`);
    console.log(`[worker] finished run ${runId}`);
  },

  {
    connection: new Redis(url, { maxRetriesPerRequest: null }),
    concurrency: 1,
  },
);

// If the processor throws (bad model id, rate limit, no key...), save WHY.
// If the processor throws (bad model id, rate limit, no key...), save WHY,
// and put the task back in To do so a human can fix it and run it again.
worker.on("failed", async (job, err) => {
  if (!job) return;
  console.error(`[worker] run ${job.data.runId} failed:`, err.message);
  await db.transaction(async (tx) => {
    const [run] = await tx
      .update(runs)
      .set({ status: "failed", error: err.message, endedAt: new Date() })
      .where(eq(runs.id, job.data.runId))
      .returning({ taskId: runs.taskId });
    if (run) await tx.update(tasks).set({ status: "todo" }).where(eq(tasks.id, run.taskId));
  });
  await publish({ type: "status", runId: job.data.runId, status: "failed" });
});
const stopSweeper = startSweeper(url);

async function shutdown() {
  console.log("[worker] shutting down...");
  await worker.close();
  await stopSweeper();
  await publisher.quit();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

console.log("[worker] online, waiting for jobs");