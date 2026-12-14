// Types shared by the web app and the worker.
// The agent event union grows in Week 2; one step type is enough for now.
export type AgentEvent =
  | { type: "thought"; runId: string; seq: number; text: string }
  | { type: "error"; runId: string; seq: number; message: string };


// The queue contract: web adds jobs, worker takes them.
// Both apps import these, so the name and job shape can never drift apart.
export const RUN_QUEUE = "runs";

export type RunJobData = {
  runId: string; // the worker loads everything else from the DB
};