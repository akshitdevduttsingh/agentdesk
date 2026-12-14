import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { RUN_QUEUE, type RunJobData } from "@agentdesk/shared";

const url = process.env.REDIS_URL;
if (!url) throw new Error("REDIS_URL is not set");

// One Queue for the whole server. In dev, Next reloads modules on every save,
// so we cache it on globalThis (same trick as the db client) to avoid
// opening a new Redis connection each time.
const globalForQueue = globalThis as unknown as { runQueue?: Queue<RunJobData> };

export const runQueue =
  globalForQueue.runQueue ??
  new Queue<RunJobData>(RUN_QUEUE, {
    // BullMQ 6 in ESM can't create the client itself: we pass one in.
    connection: new Redis(url, { maxRetriesPerRequest: null }),
  });

if (process.env.NODE_ENV !== "production") globalForQueue.runQueue = runQueue;