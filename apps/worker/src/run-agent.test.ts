import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { agents, and, approvals, asc, db, eq, runs, steps, tasks, users, workspaces } from "@agentdesk/db";
import { runAgent, type RunDeps } from "./run-agent";

// ---------------------------------------------------------------------------
// The fake model. Each call to the model returns the NEXT scripted answer.
// ---------------------------------------------------------------------------
const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

// "I want to call create_task with this title."
function callCreateTask(title: string) {
  return {
    content: [
      { type: "tool-call" as const, toolCallId: "call-1", toolName: "create_task", input: JSON.stringify({ title }) },
    ],
    finishReason: { unified: "tool-calls" as const, raw: undefined },
    usage,
    warnings: [],
  };
}

// "Here is my final answer."
function sayText(text: string) {
  return {
    content: [{ type: "text" as const, text }],
    finishReason: { unified: "stop" as const, raw: undefined },
    usage,
    warnings: [],
  };
}

function deps(...answers: ReturnType<typeof callCreateTask | typeof sayText>[]): RunDeps {
  const model = new MockLanguageModelV4({ doGenerate: answers });
  return { model: () => model, publish: async () => {} };
}

// ---------------------------------------------------------------------------
// Test data: a user, their workspace, a Planner agent, a task and a queued run.
// ---------------------------------------------------------------------------
async function seedRun() {
  const [user] = await db.insert(users).values({ id: "test-user", name: "Test", email: "test@example.com" }).returning();
  const [workspace] = await db.insert(workspaces).values({ name: "Test workspace", createdBy: user!.id }).returning();
  const [agent] = await db
    .insert(agents)
    .values({
      workspaceId: workspace!.id,
      name: "Planner",
      model: "fake-model",
      tools: ["web_search", "github_read", "create_task"],
      riskyTools: ["create_task"],
    })
    .returning();
  const [task] = await db
    .insert(tasks)
    .values({ workspaceId: workspace!.id, title: 'Create a task called "Write tests"', agentId: agent!.id, status: "running" })
    .returning();
  const [run] = await db.insert(runs).values({ taskId: task!.id, agentId: agent!.id, model: "fake-model" }).returning();
  return { workspaceId: workspace!.id, taskId: task!.id, runId: run!.id };
}

// What the web app's Approve/Deny button does to the database (see action.ts).
async function decide(runId: string, approved: boolean) {
  const [approval] = await db.select().from(approvals).where(eq(approvals.runId, runId));
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  await db.update(approvals).set({ status: approved ? "approved" : "rejected" }).where(eq(approvals.id, approval!.id));
  const answer = {
    role: "tool",
    content: [
      {
        type: "tool-approval-response",
        approvalId: approval!.approvalId,
        approved,
        ...(approved ? {} : { reason: "A human denied this action. Do not try it again." }),
      },
    ],
  };
  await db.update(runs).set({ status: "queued", messages: [...(run!.messages ?? []), answer] }).where(eq(runs.id, runId));
}

async function stepTypes(runId: string) {
  const rows = await db.select({ type: steps.type }).from(steps).where(eq(steps.runId, runId)).orderBy(asc(steps.seq));
  return rows.map((r) => r.type);
}

async function createdTasks(workspaceId: string) {
  return db.select().from(tasks).where(and(eq(tasks.workspaceId, workspaceId), eq(tasks.title, "Write tests")));
}

// Every test starts from an empty test database. Deleting users cascades to
// workspaces, agents, tasks, runs, steps and approvals.
beforeEach(async () => {
  await db.delete(users);
});
afterAll(async () => {
  await db.delete(users);
});

describe("runAgent: the approval gate", () => {
  it("pauses before a risky tool runs, and creates nothing", async () => {
    const { workspaceId, taskId, runId } = await seedRun();

    await runAgent(runId, deps(callCreateTask("Write tests")));

    const [run] = await db.select().from(runs).where(eq(runs.id, runId));
    const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
    const pending = await db.select().from(approvals).where(eq(approvals.runId, runId));
    expect(run!.status).toBe("awaiting_approval");
    expect(task!.status).toBe("needs_approval");
    expect(pending).toHaveLength(1);
    expect(pending[0]!.toolName).toBe("create_task");
    expect(pending[0]!.status).toBe("pending");
    expect(await stepTypes(runId)).toEqual(["tool_call", "approval_request"]);
    expect(await createdTasks(workspaceId)).toHaveLength(0); // the gate held
  });

  it("creates the task only after a human approves", async () => {
    const { workspaceId, runId } = await seedRun();
    await runAgent(runId, deps(callCreateTask("Write tests")));

    await decide(runId, true);
    await runAgent(runId, deps(sayText("Created the task.")));

    const [run] = await db.select().from(runs).where(eq(runs.id, runId));
    expect(run!.status).toBe("succeeded");
    expect(await createdTasks(workspaceId)).toHaveLength(1);
    expect(await stepTypes(runId)).toEqual(["tool_call", "approval_request", "tool_result", "message"]);
  });

  it("never creates the task when a human denies", async () => {
    const { workspaceId, runId } = await seedRun();
    await runAgent(runId, deps(callCreateTask("Write tests")));

    await decide(runId, false);
    await runAgent(runId, deps(sayText("I could not create the task.")));

    const [run] = await db.select().from(runs).where(eq(runs.id, runId));
    expect(run!.status).toBe("succeeded");
    expect(await createdTasks(workspaceId)).toHaveLength(0);
    expect(await stepTypes(runId)).toEqual(["tool_call", "approval_request", "message"]);
  });
});