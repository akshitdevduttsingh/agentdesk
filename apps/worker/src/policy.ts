// The agent's security policy, as a PURE function: data in, data out.
// No database, no network, so it can be tested on its own (policy.test.ts).

// What an agent falls back to if it was deleted: only tools that can't change anything.
export const READ_ONLY_TOOLS = ["web_search", "github_read"];

export type ToolPolicy = {
  allowed: string[]; // tools the model may call
  needsApproval: string[]; // allowed tools that must wait for a human "yes"
};

export function toolPolicy(
  agent: { tools: string[] | null; riskyTools: string[] | null },
  available: string[],
): ToolPolicy {
  // null = the agent was deleted → safe defaults.
  // [] = the agent was given NO tools on purpose → nothing. (?? keeps [])
  const wanted = agent.tools ?? READ_ONLY_TOOLS;

  // Start from the tools that EXIST in code, not from the database: a row
  // can only switch real tools on, never invent new ones.
  const allowed = available.filter((name) => wanted.includes(name));

  // Approval only matters for tools the agent actually has.
  const needsApproval = (agent.riskyTools ?? []).filter((name) => allowed.includes(name));

  return { allowed, needsApproval };
}