"use server";

import { refresh } from "next/cache";
import { and, approvals, db, eq, runs, tasks } from "@agentdesk/db";
import { requireWorkspace } from "@/lib/require-workspace";
import { runQueue } from "@/lib/queue";

// A human approves or denies one risky tool call. The browser sends ONLY the
// approval row's id + the decision; the server checks and builds the rest.
export async function decideApproval(approvalRowId: string, approved: boolean) {
  const { user, workspace } = await requireWorkspace();

  let resumeRunId: string | null = null;

  await db.transaction(async (tx) => {
    // IDOR: approval → run → task → MY workspace. Must still be pending.
    // FOR UPDATE locks these rows until the transaction ends, so two clicks
    // (double-click, two tabs) can't both decide the same approval.
    const [row] = await tx
      .select({
        approvalId: approvals.approvalId,
        runId: runs.id,
        taskId: tasks.id,
        messages: runs.messages,
      })
      .from(approvals)
      .innerJoin(runs, eq(runs.id, approvals.runId))
      .innerJoin(tasks, eq(tasks.id, runs.taskId))
      .where(
        and(
          eq(approvals.id, approvalRowId),
          eq(tasks.workspaceId, workspace.id),
          eq(approvals.status, "pending"),
        ),
      )
      .for("update");
    if (!row) return; // not mine, doesn't exist, or already decided

    // Save the decision forever: what, who, when.
    await tx
      .update(approvals)
      .set({ status: approved ? "approved" : "rejected", decidedBy: user.id, decidedAt: new Date() })
      .where(eq(approvals.id, approvalRowId));

    // Add the human's answer to the saved conversation, in the exact format
    // the AI SDK reads on resume.
    const messages = [
      ...(row.messages ?? []),
      {
        role: "tool",
        content: [
          {
            type: "tool-approval-response",
            approvalId: row.approvalId,
            approved,
            ...(approved ? {} : { reason: "A human denied this action. Do not try it again." }),
          },
        ],
      },
    ];
    await tx.update(runs).set({ messages }).where(eq(runs.id, row.runId));

    // The model may have asked for several risky calls at once: resume only
    // when ALL of them are decided.
    const stillPending = await tx
      .select({ id: approvals.id })
      .from(approvals)
      .where(and(eq(approvals.runId, row.runId), eq(approvals.status, "pending")));
    if (stillPending.length > 0) return;

    await tx.update(runs).set({ status: "queued" }).where(eq(runs.id, row.runId));
    await tx.update(tasks).set({ status: "running" }).where(eq(tasks.id, row.taskId));
    resumeRunId = row.runId;
  });

  // AFTER the commit (same rule as startRun). If this add fails, the run is
  // "queued" with no job, and the sweeper re-queues it within a minute.
  if (resumeRunId) await runQueue.add("run", { runId: resumeRunId }, { jobId: resumeRunId });
  refresh();
}