import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { google } from "@ai-sdk/google";
import { db, eq, runs, tasks } from "@agentdesk/db";
import { RUN_QUEUE, runChannel, workspaceChannel, type RunEvent, type RunJobData } from "@agentdesk/shared";
import { runAgent } from "./run-agent";
import { startSweeper } from "./sweeper";

const url = process.env.REDIS_URL;
if (!url) throw new Error("REDIS_URL is not set");

// A separate connection for publishing live-trace events.
const publisher = new Redis(url);

// Publish AFTER the DB write: the event means "go re-read", so the data
// must already be there when the browser re-reads.
async function publish(event: RunEvent, workspaceId?: string) {
  const message = JSON.stringify(event);
  await publisher.publish(runChannel(event.runId), message);
  // Status changes move the card on the board → tell that workspace's board too.
  if (workspaceId) await publisher.publish(workspaceChannel(workspaceId), message);
}

const worker = new Worker<RunJobData>(
  RUN_QUEUE,
  // The real world: Gemini as the model, Redis for live events.
  (job) => runAgent(job.data.runId, { model: (id) => google(id), publish }),
  {
    connection: new Redis(url, { maxRetriesPerRequest: null }),
    concurrency: 1,
    // Delete finished jobs right away, so the SAME jobId (= run id) can be
    // queued again when the run resumes after an approval.
    removeOnComplete: { count: 0 },
  },
);
// If the processor throws (bad model id, rate limit, no key...), save WHY,
// and put the task back in To do so a human can fix it and run it again.
worker.on("failed", async (job, err) => {
  if (!job) return;
  console.error(`[worker] run ${job.data.runId} failed:`, err.message);
  // The transaction also hands back the workspace, so we know which board to tell.
  const workspaceId = await db.transaction(async (tx) => {
    const [run] = await tx
      .update(runs)
      .set({ status: "failed", error: err.message, endedAt: new Date() })
      .where(eq(runs.id, job.data.runId))
      .returning({ taskId: runs.taskId });
    if (!run) return undefined;
    const [task] = await tx
      .update(tasks)
      .set({ status: "todo" })
      .where(eq(tasks.id, run.taskId))
      .returning({ workspaceId: tasks.workspaceId });
    return task?.workspaceId;
  });
  await publish({ type: "status", runId: job.data.runId, status: "failed" }, workspaceId);
});

const stopSweeper = startSweeper(url);

// Graceful shutdown: on Ctrl+C, finish the current job before exiting.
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