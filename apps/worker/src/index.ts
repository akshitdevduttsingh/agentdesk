// Week 2: BullMQ consumer + agent loop. Week 3: realtime server.
import type { AgentEvent } from "@agentdesk/shared";

const hello: AgentEvent = { type: "thought", runId: "boot", seq: 0, text: "worker online" };
console.log(`[worker] ${hello.text}`);
