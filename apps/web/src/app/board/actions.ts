"use server";

import { refresh } from "next/cache";
import { agents, and, db, eq, runs, tasks, taskStatus, type TaskStatus } from "@agentdesk/db";
import { requireWorkspace } from "@/lib/require-workspace";
import { isModelId } from "./models";
import { runQueue } from "@/lib/queue";
import { runLimitError } from "@/lib/run-limit";

export async function createTask(formData: FormData) {
  // 1. WHO is asking? Never trust the form for this; use the session.
  const { workspace } = await requireWorkspace();

  // 2. Validate input on the server (the browser's checks can be bypassed).
  const title = String(formData.get("title") ?? "").trim();
  if (title.length === 0 || title.length > 200) return;

  // 3. Save. Status defaults to "todo" in the schema.
  await db.insert(tasks).values({ workspaceId: workspace.id, title });

  // 4. Re-render the board so the new task shows up.
  refresh();
}
// A type guard: returns true only for real statuses, and tells TypeScript so.
function isTaskStatus(value: string): value is TaskStatus {
  return (taskStatus.enumValues as readonly string[]).includes(value);
}

export async function updateTaskStatus(taskId: string, status: string) {
  const { workspace } = await requireWorkspace();

  if (!isTaskStatus(status)) return; // reject anything not in the enum

  await db
    .update(tasks)
    .set({ status })
    // BOTH conditions: this task id AND it belongs to MY workspace.
    .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, workspace.id)));

  refresh();
}
export async function createAgent(formData: FormData) {
  const { workspace } = await requireWorkspace();

  const name = String(formData.get("name") ?? "").trim();
  const model = String(formData.get("model") ?? "");
  if (name.length === 0 || name.length > 60) return;
  if (!isModelId(model)) return;

  await db.insert(agents).values({
    workspaceId: workspace.id,
    name,
    model,
    // Read-only tools run freely. create_task changes data → needs approval.
    tools: ["web_search", "github_read", "create_task"],
    riskyTools: ["create_task"],
    systemPrompt: "You are a helpful assistant that completes tasks step by step.",
  });

  refresh();
}
// Returns a message to show the user, or null if the run started.
export async function startRun(taskId: string, agentId: string): Promise<string | null> {
  const { workspace } = await requireWorkspace();

  // IDOR checks: the task AND the agent must both be in MY workspace.
  const [task] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, workspace.id)));
  const [agent] = await db
    .select({ id: agents.id, model: agents.model })
    .from(agents)
    .where(and(eq(agents.id, agentId), eq(agents.workspaceId, workspace.id)));
  if (!task || !agent) return "Task or agent not found.";

  // Check BEFORE creating anything, so a blocked click leaves no trace.
  const limitError = await runLimitError(workspace.id);
  if (limitError) return limitError;

  // All or nothing: mark the task running AND create its run.
  // The transaction returns the new run so we know its id.
  const run = await db.transaction(async (tx) => {
    await tx
      .update(tasks)
      .set({ agentId: agent.id, status: "running" })
      .where(eq(tasks.id, task.id));
    const [created] = await tx
      .insert(runs)
      .values({
        taskId: task.id,
        agentId: agent.id,
        model: agent.model, // snapshot: what this run actually uses
      })
      .returning({ id: runs.id });
    return created;
  });
  if (!run) return "Could not start the run. Please try again.";

  // AFTER the commit: hand the run to the worker.
  try {
    await runQueue.add("run", { runId: run.id }, { jobId: run.id });
  } catch {
    // The queue refused the job, so no worker will pick it up. Fail the run
    // AND put the task back in To do, together, so the card isn't stuck.
    await db.transaction(async (tx) => {
      await tx
        .update(runs)
        .set({ status: "failed", error: "Could not queue the run", endedAt: new Date() })
        .where(eq(runs.id, run.id));
      await tx.update(tasks).set({ status: "todo" }).where(eq(tasks.id, task.id));
    });
    refresh();
    return "Could not start the run. Please try again.";
  }

  refresh();
  return null;
}