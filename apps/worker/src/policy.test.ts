import { describe, expect, it } from "vitest";
import { READ_ONLY_TOOLS, toolPolicy } from "./policy";

// The tools that exist in code (what makeTools() returns).
const AVAILABLE = ["web_search", "github_read", "create_task"];

describe("toolPolicy", () => {
  it("gives the agent only the tools it lists", () => {
    const policy = toolPolicy({ tools: ["web_search"], riskyTools: [] }, AVAILABLE);
    expect(policy.allowed).toEqual(["web_search"]);
  });

  it("ignores tool names that don't exist in code", () => {
    const policy = toolPolicy(
      { tools: ["web_search", "delete_everything"], riskyTools: ["delete_everything"] },
      AVAILABLE,
    );
    expect(policy.allowed).toEqual(["web_search"]);
    expect(policy.needsApproval).toEqual([]);
  });

  it("falls back to read-only tools when the agent was deleted", () => {
    const policy = toolPolicy({ tools: null, riskyTools: null }, AVAILABLE);
    expect(policy.allowed).toEqual(READ_ONLY_TOOLS);
    expect(policy.allowed).not.toContain("create_task");
    expect(policy.needsApproval).toEqual([]);
  });

  it("requires approval for a risky tool the agent has", () => {
    const policy = toolPolicy(
      { tools: ["web_search", "create_task"], riskyTools: ["create_task"] },
      AVAILABLE,
    );
    expect(policy.allowed).toContain("create_task");
    expect(policy.needsApproval).toEqual(["create_task"]);
  });

  it("does not offer a risky tool the agent doesn't have", () => {
    const policy = toolPolicy({ tools: ["web_search"], riskyTools: ["create_task"] }, AVAILABLE);
    expect(policy.allowed).not.toContain("create_task");
    expect(policy.needsApproval).toEqual([]);
  });

  it("gives no tools to an agent that was given none on purpose", () => {
    const policy = toolPolicy({ tools: [], riskyTools: [] }, AVAILABLE);
    expect(policy.allowed).toEqual([]);
  });
});