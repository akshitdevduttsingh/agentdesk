import { and, count, db, eq, gt, runs, tasks } from "@agentdesk/db";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PER_WORKSPACE = 10;
const MAX_TOTAL = 50;

// Returns a message if the limit is reached, or null if the run may start.
export async function runLimitError(workspaceId: string): Promise<string | null> {
  const since = new Date(Date.now() - DAY_MS);

  // runs has no workspace_id, so we reach the workspace through its task.
  const [mine] = await db
    .select({ total: count() })
    .from(runs)
    .innerJoin(tasks, eq(tasks.id, runs.taskId))
    .where(and(eq(tasks.workspaceId, workspaceId), gt(runs.createdAt, since)));
  if ((mine?.total ?? 0) >= MAX_PER_WORKSPACE) {
    return "You have used your 10 runs for today. Please try again tomorrow.";
  }

  const [everyone] = await db
    .select({ total: count() })
    .from(runs)
    .where(gt(runs.createdAt, since));
  if ((everyone?.total ?? 0) >= MAX_TOTAL) {
    return "The demo has reached its daily limit. Please try again tomorrow.";
  }

  return null;
}