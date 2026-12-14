import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { db, eq, runs, tasks } from "@agentdesk/db";
import { RUN_QUEUE, type RunJobData } from "@agentdesk/shared";

const url = process.env.REDIS_URL;
if (!url) throw new Error("REDIS_URL is not set");

const worker = new Worker<RunJobData>(
  RUN_QUEUE,
  // The processor: BullMQ calls this once per job.
  async (job) => {
    const { runId } = job.data;
    console.log(`[worker] picked up run ${runId}`);

    await db
      .update(runs)
      .set({ status: "running", startedAt: new Date() })
      .where(eq(runs.id, runId));

    // Stand-in for the AI agent (Day 9). Just wait 3 seconds.
    await new Promise((resolve) => setTimeout(resolve, 3000));

    const [run] = await db
      .update(runs)
      .set({ status: "succeeded", endedAt: new Date() })
      .where(eq(runs.id, runId))
      .returning({ taskId: runs.taskId });

    // Move the task card to Done so you can see it on the board.
    if (run) await db.update(tasks).set({ status: "done" }).where(eq(tasks.id, run.taskId));
    console.log(`[worker] finished run ${runId}`);
  },
  {
    connection: new Redis(url, { maxRetriesPerRequest: null }),
    concurrency: 1, // one run at a time for now
  },
);

// If the processor throws, record WHY on the run instead of losing the error.
worker.on("failed", async (job, err) => {
  if (!job) return;
  console.error(`[worker] run ${job.data.runId} failed:`, err.message);
  await db
    .update(runs)
    .set({ status: "failed", error: err.message, endedAt: new Date() })
    .where(eq(runs.id, job.data.runId));
});

// Graceful shutdown: on Ctrl+C, finish the current job before exiting.
async function shutdown() {
  console.log("[worker] shutting down...");
  await worker.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

console.log("[worker] online, waiting for jobs");