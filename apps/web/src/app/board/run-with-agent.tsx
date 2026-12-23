"use client";

import { useState, useTransition } from "react";
import { startRun } from "./actions";

type AgentOption = { id: string; name: string };

export function RunWithAgent({ taskId, agents }: { taskId: string; agents: AgentOption[] }) {
  const [pickedId, setPickedId] = useState("");
  // Worked out on every render, so an agent added later is noticed.
  const agentId = agents.some((a) => a.id === pickedId) ? pickedId : (agents[0]?.id ?? "");
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Hooks above, early return below (React's rule: hooks always run first).
  if (agents.length === 0) return null;

  return (
    <div className="mt-2">
      <div className="flex gap-1">
        <select
          value={agentId}
          onChange={(e) => setPickedId(e.target.value)}
          className="flex-1 rounded border p-1 text-sm"
        >
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              🤖 {agent.name}
            </option>
          ))}
        </select>
        <button
          disabled={isPending || !agentId}
          onClick={() =>
            startTransition(async () => {
              setError(await startRun(taskId, agentId));
            })
          }
          className="rounded bg-black px-2 text-sm text-white disabled:opacity-50"
        >
          {isPending ? "…" : "Run"}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
