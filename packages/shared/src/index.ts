// Types shared by the web app and the worker.
// The agent event union grows in Week 2; one step type is enough for now.
export type AgentEvent =
  | { type: "thought"; runId: string; seq: number; text: string }
  | { type: "error"; runId: string; seq: number; message: string };
