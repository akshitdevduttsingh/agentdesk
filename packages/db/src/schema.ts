import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

// Reused on every table: when the row was created / last changed.
// `withTimezone` stores an exact moment, so times stay correct across time zones.
const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

// ---------------------------------------------------------------------------
// users: shaped the way Better Auth expects (text id, email_verified, image),
// so the auth step can plug in without changing this table.
// ---------------------------------------------------------------------------
export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  ...timestamps,
});

// ---------------------------------------------------------------------------
// Better Auth tables. Property names (userId, expiresAt...) must match what
// Better Auth expects; the database column names can be snake_case.
// ---------------------------------------------------------------------------

// sessions: who is logged in right now. One row per logged-in browser.
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(), // the value stored in the cookie
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"), // which browser/device
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

// accounts: HOW a user logs in. For email + password, the password HASH
// lives here (never the real password). Google/GitHub login would add rows.
export const accounts = pgTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(), // "credential" = email + password
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    password: text("password"), // the hash
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    ...timestamps,
  },
  (t) => [index("accounts_user_idx").on(t.userId)],
);

// verifications: short-lived codes (e.g. "verify your email" links).
export const verifications = pgTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(), // e.g. the email being verified
    value: text("value").notNull(), // the code
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);
// ---------------------------------------------------------------------------
// workspaces: one board's container. Every task and agent belongs to one.
// ---------------------------------------------------------------------------
export const workspaces = pgTable("workspaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  ...timestamps,
});

// ---------------------------------------------------------------------------
// memberships: which users belong to which workspaces.
// A separate table (not users.workspace_id) so inviting members later
// needs no redesign. Roles come later too.
// ---------------------------------------------------------------------------
export const memberships = pgTable(
  "memberships",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    createdAt: timestamps.createdAt,
  },
  // The pair is the key: a user can't join the same workspace twice.
  (t) => [primaryKey({ columns: [t.userId, t.workspaceId] })],
);

// ---------------------------------------------------------------------------
// agents: an LLM + the tools it may call. `riskyTools` lists the tools that
// must wait for human approval (the approval gate, Week 3).
// ---------------------------------------------------------------------------
export const agents = pgTable(
  "agents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    model: text("model").notNull(),
    systemPrompt: text("system_prompt").notNull().default(""),
    tools: text("tools").array().notNull().default([]),
    riskyTools: text("risky_tools").array().notNull().default([]),
    ...timestamps,
  },
  (t) => [index("agents_workspace_idx").on(t.workspaceId)],
);

// ---------------------------------------------------------------------------
// tasks: the cards on the board.
// ---------------------------------------------------------------------------
export const taskStatus = pgEnum("task_status", [
  "todo",
  "running",
  "needs_approval",
  "done",
]);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: taskStatus("status").notNull().default("todo"),
    // Optional: a task can sit unassigned. Deleting the agent un-assigns it.
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    // Order of cards inside a column (lower = higher up).
    position: integer("position").notNull().default(0),
    ...timestamps,
  },
  // The board's main query: "tasks in workspace X with status Y".
  (t) => [index("tasks_workspace_status_idx").on(t.workspaceId, t.status)],
);
// ---------------------------------------------------------------------------
// runs: ONE attempt by an agent at a task. A task can have many runs.
// ---------------------------------------------------------------------------
export const runStatus = pgEnum("run_status", [
  "queued", // waiting in the job queue
  "running", // the worker is executing it
  "awaiting_approval", // paused for a human (Week 3)
  "succeeded",
  "failed",
  "cancelled",
]);

export const runs = pgTable(
  "runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    // If the agent is deleted later, keep the run's history (set null).
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    status: runStatus("status").notNull().default("queued"),
    // Copied from the agent when the run starts: a snapshot of what was used.
    model: text("model").notNull(),
    totalTokens: integer("total_tokens").notNull().default(0),
    error: text("error"), //// why it failed, if it did
    // The conversation with the model so far. Saved when the run pauses for
    // approval, loaded again to resume. Null until the first pause.
    messages: jsonb("messages").$type<unknown[]>(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("runs_task_idx").on(t.taskId)],
);

// ---------------------------------------------------------------------------
// steps: every thought / tool call / result in a run. This IS the trace.
// Steps are only ever added, never edited, so there's no updated_at.
// ---------------------------------------------------------------------------
export const stepType = pgEnum("step_type", [
  "thought",
  "tool_call",
  "tool_result",
  "message",
  "approval_request",
  "error",
]);

export const steps = pgTable(
  "steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(), // 1, 2, 3… order within the run
    type: stepType("type").notNull(),
    // The step's details. Shape depends on `type` (text, tool name + args, …).
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    tokens: integer("tokens").notNull().default(0),
    createdAt: timestamps.createdAt,
  },
  // No two steps in a run can share a seq number. Also makes
  // "steps of run X in order" fast, since a unique rule creates an index.
  (t) => [unique("steps_run_seq_unique").on(t.runId, t.seq)],
);
// ---------------------------------------------------------------------------
// approvals: a risky tool call waiting for (or decided by) a human.
// One row per request; the decision is saved forever (who + when).
// ---------------------------------------------------------------------------
export const approvalStatus = pgEnum("approval_status", ["pending", "approved", "rejected"]);

export const approvals = pgTable(
  "approvals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    approvalId: text("approval_id").notNull(), // the AI SDK's id for this request
    toolCallId: text("tool_call_id").notNull(),
    toolName: text("tool_name").notNull(),
    input: jsonb("input").$type<Record<string, unknown>>().notNull().default({}),
    status: approvalStatus("status").notNull().default("pending"),
    // Who decided. If that user is deleted, keep the record (set null).
    decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamps.createdAt,
  },
  (t) => [index("approvals_run_idx").on(t.runId)],
);

// Row types inferred from the tables, for use across the app.
export type User = typeof users.$inferSelect;
export type Workspace = typeof workspaces.$inferSelect;
export type Agent = typeof agents.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type NewTask = typeof tasks.$inferInsert;
export type TaskStatus = (typeof taskStatus.enumValues)[number];
export type Run = typeof runs.$inferSelect;
export type Step = typeof steps.$inferSelect;
export type RunStatus = (typeof runStatus.enumValues)[number];
export type Approval = typeof approvals.$inferSelect;