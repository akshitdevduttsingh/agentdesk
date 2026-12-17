import { tool } from "ai";
import { z } from "zod";
import { db, tasks } from "@agentdesk/db";

// Some public APIs (Wikipedia, GitHub) reject requests with no User-Agent.
const USER_AGENT = "AgentDesk/0.1 (portfolio project)";

export const webSearch = tool({
  description:
    "Search Wikipedia for facts about a topic. Returns the top matching articles with a short snippet and link.",
  inputSchema: z.object({
    query: z.string().min(1).describe("What to search for, e.g. 'message queue'"),
  }),
  execute: async ({ query }) => {
    const url = new URL("https://en.wikipedia.org/w/api.php");
    url.search = new URLSearchParams({
      action: "query",
      list: "search",
      srsearch: query,
      srlimit: "5",
      format: "json",
    }).toString();

    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
    // Return the error instead of throwing: the model can read it and try again.
    if (!res.ok) return { error: `Search failed: HTTP ${res.status}` };

    const data = (await res.json()) as {
      query?: { search?: { title: string; snippet: string }[] };
    };
    const results = (data.query?.search ?? []).map((r) => ({
      title: r.title,
      snippet: r.snippet.replace(/<[^>]+>/g, ""), // strip Wikipedia's <span> highlight tags
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(r.title.replaceAll(" ", "_"))}`,
    }));
    return { results };
  },
});

export const githubRead = tool({
  description:
    "Read a public GitHub repository: description, stars, main language and the start of its README.",
  inputSchema: z.object({
    owner: z.string().min(1).describe("Repository owner, e.g. 'vercel'"),
    repo: z.string().min(1).describe("Repository name, e.g. 'next.js'"),
  }),
  execute: async ({ owner, repo }) => {
    const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const headers = { "User-Agent": USER_AGENT, Accept: "application/vnd.github+json" };

    const res = await fetch(base, { headers });
    if (!res.ok) return { error: `GitHub returned HTTP ${res.status} for ${owner}/${repo}` };
    const info = (await res.json()) as {
      full_name: string;
      description: string | null;
      stargazers_count: number;
      language: string | null;
    };

    // "raw" Accept header: GitHub sends the README as plain text, not base64 JSON.
    const readmeRes = await fetch(`${base}/readme`, {
      headers: { ...headers, Accept: "application/vnd.github.raw" },
    });
    // Cap the size: a huge README would waste tokens (and your free quota).
    const readme = readmeRes.ok ? (await readmeRes.text()).slice(0, 4000) : "(no README)";

    return {
      name: info.full_name,
      description: info.description,
      stars: info.stargazers_count,
      language: info.language,
      readme,
    };
  },
});
// Build the tool set for ONE run. create_task needs to know which workspace
// it writes to, so tools are made per run instead of being one fixed object.
export function makeTools(ctx: { workspaceId: string }) {
  const createTask = tool({
    description:
      "Add a new task card to the user's board, in the To do column. Use it when the user asks you to create, add or plan tasks.",
    inputSchema: z.object({
      title: z.string().min(1).max(200).describe("Short task title, e.g. 'Write the README'"),
    }),
    // RISKY: this changes the user's data. The worker gates it behind a human
    // approval (agents.risky_tools), so this only runs after "Approve".
    execute: async ({ title }) => {
      const [task] = await db
        .insert(tasks)
        .values({ workspaceId: ctx.workspaceId, title })
        .returning({ id: tasks.id });
      return { created: true, taskId: task?.id, title };
    },
  });

  // The keys are the tool names the model sees (and agents.tools stores).
  return { web_search: webSearch, github_read: githubRead, create_task: createTask };
}