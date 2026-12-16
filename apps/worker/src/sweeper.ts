import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { and, db, eq, lt, runs } from "@agentdesk/db";
import { RUN_QUEUE, type RunJobData } from "@agentdesk/shared";

const SWEEP_EVERY_MS = 60_000; // check once a minute
const STALE_AFTER_MS = 60_000; // "queued" for over a minute = probably lost

// Reconciliation: the DB says what SHOULD be queued; make Redis match.
export function startSweeper(redisUrl: string) {
  const queue = new Queue<RunJobData>(RUN_QUEUE, {
    connection: new Redis(redisUrl, { maxRetriesPerRequest: null }),
  });

  async function sweep() {
    const cutoff = new Date(Date.now() - STALE_AFTER_MS);
    const stale = await db
      .select({ id: runs.id })
      .from(runs)
      .where(and(eq(runs.status, "queued"), lt(runs.createdAt, cutoff)));

    for (const run of stale) {
      // Same jobId as startRun → if the job still exists, BullMQ ignores this.
      // That's what makes the sweeper safe to run any number of times.
      await queue.add("run", { runId: run.id }, { jobId: run.id });
    }
    if (stale.length > 0) console.log(`[sweeper] checked ${stale.length} stale run(s)`);
  }

  // A failed sweep (DB or Redis hiccup) must not crash the worker: log and retry next minute.
  const safeSweep = () => sweep().catch((err) => console.error("[sweeper] failed:", err));

  void safeSweep(); // once right away, at startup
  const timer = setInterval(safeSweep, SWEEP_EVERY_MS);

  // Give the caller a way to stop cleanly (used in shutdown).
  return async () => {
    clearInterval(timer);
    await queue.close();
  };
}