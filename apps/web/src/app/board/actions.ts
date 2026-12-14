"use server";

import { refresh } from "next/cache";
import { agents, and, db, eq, runs, tasks, taskStatus, type TaskStatus } from "@agentdesk/db";
import { requireWorkspace } from "@/lib/require-workspace";
import { isModelId } from "./models";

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
    // The 2 Core tools (we'll build them on Day 10).
    tools: ["web_search", "github_read"],
    systemPrompt: "You are a helpful assistant that completes tasks step by step.",
  });

  refresh();
}
export async function startRun(taskId: string, agentId: string) {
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
  if (!task || !agent) return;

  // All or nothing: mark the task running AND create its run.
  await db.transaction(async (tx) => {
    await tx
      .update(tasks)
      .set({ agentId: agent.id, status: "running" })
      .where(eq(tasks.id, task.id));
    await tx.insert(runs).values({
      taskId: task.id,
      agentId: agent.id,
      model: agent.model, // snapshot: what this run actually uses
    });
  });

  refresh();
}