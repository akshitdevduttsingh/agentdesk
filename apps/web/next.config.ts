import { existsSync } from "node:fs";
import type { NextConfig } from "next";

// The single .env lives at the repo root (shared by web, worker and db).
// Load it here so Next.js can see DATABASE_URL and BETTER_AUTH_SECRET.
// On Vercel there's no .env file; variables come from the dashboard instead.
const rootEnv = "../../.env";
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Our own workspace package is TypeScript source; let Next.js compile it.
  transpilePackages: ["@agentdesk/db", "@agentdesk/shared"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;