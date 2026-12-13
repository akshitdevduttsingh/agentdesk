"use server";

import { refresh } from "next/cache";
import { and, db, eq, tasks, taskStatus, type TaskStatus } from "@agentdesk/db";
import { requireWorkspace } from "@/lib/require-workspace";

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