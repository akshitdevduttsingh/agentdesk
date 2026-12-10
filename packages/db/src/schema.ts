import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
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

// Row types inferred from the tables, for use across the app.
export type User = typeof users.$inferSelect;
export type Workspace = typeof workspaces.$inferSelect;
export type Agent = typeof agents.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type NewTask = typeof tasks.$inferInsert;
export type TaskStatus = (typeof taskStatus.enumValues)[number];
