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

// A "something changed, go re-read" ping. It carries no step data:
// the DB stays the single source of truth.
export type RunEvent =
  | { type: "step"; runId: string; seq: number }
  | {
    type: "status";
    runId: string;
    status: "running" | "awaiting_approval" | "succeeded" | "failed";
  };