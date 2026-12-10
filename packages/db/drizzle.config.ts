import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

// The single .env lives at the repo root.
config({ path: "../../.env" });

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./migrations", // generated SQL files, committed to git
  dbCredentials: { url: process.env.DATABASE_URL! },
  strict: true, // ask before running destructive changes
  verbose: true,
});
