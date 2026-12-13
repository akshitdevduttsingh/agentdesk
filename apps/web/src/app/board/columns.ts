import type { TaskStatus } from "@agentdesk/db";

// The 4 board columns, in order. Used by the board AND the status dropdown.
export const COLUMNS: { status: TaskStatus; title: string }[] = [
  { status: "todo", title: "To do" },
  { status: "running", title: "Running" },
  { status: "needs_approval", title: "Needs approval" },
  { status: "done", title: "Done" },
];