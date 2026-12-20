// Contracts shared by the web app and the worker.

// The queue contract: web adds jobs, worker takes them.
export const RUN_QUEUE = "runs";

export type RunJobData = {
  runId: string; // the worker loads everything else from the DB
};

// The live-trace contract: after every change to a run, the worker publishes
// a RunEvent on this Redis channel; the web app forwards it to the browser.
export function runChannel(runId: string) {
  return `run:${runId}`;
}
// The board contract: the worker ALSO publishes every status change on the
// run's workspace channel, so an open board can refresh itself. One channel
// per workspace = a browser only ever hears about its own workspace.
export function workspaceChannel(workspaceId: string) {
  return `workspace:${workspaceId}`;
}

// A "something changed, go re-read" ping. It carries no step data:
// the DB stays the single source of truth.
export type RunEvent =
  | { type: "step"; runId: string; seq: number }
  | {
    type: "status";
    runId: string;
    status: "running" | "awaiting_approval" | "succeeded" | "failed";
  };