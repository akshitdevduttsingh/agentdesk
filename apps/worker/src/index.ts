import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { generateText } from "ai";
import { google } from "@ai-sdk/google";
import { agents, db, eq, runs, steps, tasks } from "@agentdesk/db";
import { RUN_QUEUE, type RunJobData } from "@agentdesk/shared";

const url = process.env.REDIS_URL;
if (!url) throw new Error("REDIS_URL is not set");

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

    // The real AI call. The API key is read from GOOGLE_GENERATIVE_AI_API_KEY.
    const result = await generateText({
      model: google(row.model), // the model snapshotted on the run
      instructions: row.systemPrompt || "You are a helpful assistant.",
      prompt: row.description ? `${row.title}\n\n${row.description}` : row.title,
    });
    const tokens = result.usage.totalTokens ?? 0;
    console.log(`[worker] model answered (${tokens} tokens)`);

    // Save the answer as the trace's first step, finish the run, move the
    // task to Done. One transaction: all three happen, or none do.
    await db.transaction(async (tx) => {
      await tx.insert(steps).values({
        runId,
        seq: 1,
        type: "message",
        payload: { text: result.text },
        tokens,
      });
      await tx
        .update(runs)
        .set({ status: "succeeded", totalTokens: tokens, endedAt: new Date() })
        .where(eq(runs.id, runId));
      await tx.update(tasks).set({ status: "done" }).where(eq(tasks.id, row.taskId));
    });
    console.log(`[worker] finished run ${runId}`);
  },
  {
    connection: new Redis(url, { maxRetriesPerRequest: null }),
    concurrency: 1,
  },
);

// If the processor throws (bad model id, rate limit, no key...), save WHY.
worker.on("failed", async (job, err) => {
  if (!job) return;
  console.error(`[worker] run ${job.data.runId} failed:`, err.message);
  await db
    .update(runs)
    .set({ status: "failed", error: err.message, endedAt: new Date() })
    .where(eq(runs.id, job.data.runId));
});

async function shutdown() {
  console.log("[worker] shutting down...");
  await worker.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

console.log("[worker] online, waiting for jobs");