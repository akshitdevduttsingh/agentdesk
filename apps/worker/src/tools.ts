import { tool } from "ai";
import { z } from "zod";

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

// The keys are the tool names the model sees. They match agents.tools in the DB.
export const tools = { web_search: webSearch, github_read: githubRead };