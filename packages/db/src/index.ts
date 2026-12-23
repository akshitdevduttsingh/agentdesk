import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error("DATABASE_URL is not set. Copy .env.example to .env at the repo root.");
}

// In development, Next.js reloads modules on every save. Without this cache,
// each reload would open a new connection pool until Postgres runs out of
// connections. Storing the pool on globalThis lets reloads reuse it.
const globalForDb = globalThis as unknown as { pgClient?: postgres.Sql };

const client = globalForDb.pgClient ?? postgres(url, { max: 10 });
if (process.env.NODE_ENV !== "production") globalForDb.pgClient = client;

// `db` is what the web app and the worker import to run queries.
// Passing `schema` gives fully typed results, e.g. db.select().from(tasks).
export const db = drizzle(client, { schema });

export * from "./schema";
export { eq, and, or, desc, asc, lt, gt, count } from "drizzle-orm";