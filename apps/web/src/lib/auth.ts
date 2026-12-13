import { db, users, sessions, accounts, verifications } from "@agentdesk/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createPersonalWorkspace } from "./workspaces";

export const auth = betterAuth({
  // Where Better Auth stores users and sessions: our Postgres, via Drizzle.
  database: drizzleAdapter(db, {
    provider: "pg",
    // Better Auth's model names → our Drizzle tables (ours are plural).
    schema: {
      user: users,
      session: sessions,
      account: accounts,
      verification: verifications,
    },
  }),
  // Turn on sign-up / sign-in with email + password.
  emailAndPassword: { enabled: true },
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          await createPersonalWorkspace(user.id, user.name);
        },
      },
    },
  },
});