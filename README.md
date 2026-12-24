# AgentDesk

**A control room for AI agents.** Assign tasks to agents on a board, watch every step they take stream in live, and approve risky actions before they run.

**[Try the live demo](https://agentdesk-woad.vercel.app)** · sign up, add an agent, create a task and click **Run**
![Demo: an agent runs a task, pauses for approval, and finishes after a human approves](docs/demo.gif)

## The demo in 60 seconds

1. Create a task, pick an agent, click **Run**.
2. The card moves to **Running** on its own. The agent works in a background worker, and every tool call and answer appears **live** in the run's timeline.
3. The agent wants to do something **risky** (here: write a new card to your board). It **pauses** and the card moves to **Needs approval**.
4. You click **Approve** or **Deny**. The run resumes from exactly where it stopped, and the board updates without a refresh.

## What the agents can and can't do

| Can | Can't |
|---|---|
| Answer questions and write text | Browse the live web, news or prices |
| Search Wikipedia | Read private repos or your files |
| Read a public GitHub repo's description and the start of its README | Run code or send emails |
| Add a card to your board, after you approve it | Remember earlier runs or chat back and forth |

- **Limits:** 10 runs a day per workspace, 50 a day for the whole demo, and at most 8 agent steps each time a run starts or resumes.
- This is a learning project. Answers can be wrong, so please don't enter private information.

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|pages and Server Actions| W[Next.js on Vercel]
  W -->|read and write| P[(Postgres on Neon)]
  W -->|enqueue run| Q[(Redis on Railway)]
  Q -->|job| K[Worker on Railway]
  K -->|agent loop| G[Gemini and tools]
  K -->|save every step| P
  K -->|publish events| Q
  Q -->|pub/sub| W
  W -->|Server-Sent Events| B
```

- The **web app** never runs an agent. It saves the run, puts a job on the queue and returns at once.
- The **worker** is a long-running process: it takes jobs, runs the agent loop, saves each step to Postgres and publishes a small "something changed" event on Redis.
- The browser listens over **SSE**, and on each event it re-reads the page from the database ("notify, then refetch"). Postgres stays the single source of truth.

Why each piece was chosen: **[ARCHITECTURE.md](ARCHITECTURE.md)**.

## Engineering highlights

- **Pause by saving, resume by reloading.** When a risky tool needs approval, the worker saves the whole model conversation to the run and finishes the job. Approving appends the decision and re-queues the same run. A human can take hours to decide without holding a worker. ([worker](apps/worker/src/run-agent.ts), [decision](apps/web/src/app/runs/%5Bid%5D/action.ts))
- **No double decisions.** The approval row is locked with `SELECT … FOR UPDATE` inside a transaction, so two fast clicks (or two tabs) can't both approve.
- **Least privilege for agents.** Each agent row lists the tools it may use and which of them are risky. The model chooses *what* to do; the code decides *what it's allowed* to do, and the workspace a tool writes to is loaded from the run in the database, never taken from the model. ([tools](apps/worker/src/tools.ts))
- **Idempotent jobs.** A run's job id is the run id, so the same run can't be queued twice. A sweeper re-queues runs stuck in `queued` (e.g. if Redis was down at the wrong moment). ([sweeper](apps/worker/src/sweeper.ts))
- **Enqueue after commit.** The run row is written in a transaction first, and the job is added only after the commit, so the worker never picks up a run that doesn't exist yet.
- **One live channel per workspace.** The server picks the Redis channel from the user's session, so a browser can only ever hear its own workspace. The board only keeps a stream open while a run is in flight. ([SSE helper](apps/web/src/lib/sse.ts))
- **The approval gate is tested end to end.** The agent loop takes its model as a dependency, so tests swap Gemini for a scripted fake model and run the real tools, policy and pause/resume code against a real Postgres. They prove a risky tool never runs before a human approves, runs after an approval, and never runs after a denial. The tool policy itself is a pure function with its own unit tests. ([agent-loop tests](apps/worker/src/run-agent.test.ts), [policy tests](apps/worker/src/policy.test.ts))
- **IDOR checks everywhere.** Every run page and event stream joins back to the task's workspace before returning anything.

## Measured, not guessed

- **BullMQ is chatty:** with zero jobs, the worker sent about **40 Redis commands a minute** (Lua scripts and polling). That's why Redis runs on uptime-billed Railway instead of a per-command plan.
- **A run with one approval costs about 750 tokens** on Gemini 3.5 Flash-Lite.
- **The worker doesn't sleep on Railway's free plan:** after 22 hours with no jobs, a run was picked up **1.4 s** after the click and finished in **2.6 s** (one Wikipedia search, 1,038 tokens).
- **Neon's pooler works with postgres.js prepared statements.** Sign-up and agent runs went through the pooled connection with no `prepare: false`; tested in production instead of copying a setting.

## Problems I hit while deploying

- **Worked locally, would crash in production:** the worker runs TypeScript with `tsx`, which was in `devDependencies`. Hosts that skip dev dependencies would fail with `tsx: not found`. Moved it to `dependencies`.
- **Private networking is per project:** Railway put the worker in a separate project from Redis, so they couldn't talk privately. Rebuilt it inside one project.
- **The web app is outside Railway's network:** Vercel reaches Redis through a TCP proxy with the password, while the worker uses the private address.
- **A deploy that never happened:** Vercel skips commits that don't touch the app's folder, so an empty commit was "canceled". A manual redeploy fixed it.
- **"Invalid origin" on sign-in:** every Vercel deployment gets its own URL, but auth checks the request's origin against one base URL. It has to be the stable production domain.

## Tech stack

| Layer | Choice |
|---|---|
| Language | TypeScript (strict) everywhere |
| Web app | Next.js 16 (App Router, Server Actions), React 19, Tailwind CSS |
| Database | PostgreSQL + Drizzle ORM, migrations committed to git |
| Auth | Better Auth (email and password) |
| Background jobs | BullMQ on Redis |
| Live updates | Server-Sent Events + Redis pub/sub |
| AI | Vercel AI SDK with Google Gemini (tool calling, tool approval) |
| Agent tools | `web_search` (Wikipedia), `github_read` (GitHub REST), `create_task` (risky) |
| Deploy | Vercel (web), Railway (worker + Redis), Neon (Postgres), all in Singapore |
| Testing | Vitest: unit tests for the tool policy, and agent-loop tests with a mocked model against a real Postgres. GitHub Actions runs typecheck, lint and tests (with a Postgres service) on every push; Railway only deploys commits that pass |

## Run it locally

**You need:** Node.js 26+, pnpm 12, Docker Desktop, and a free Gemini API key from Google AI Studio.

```bash
git clone <this-repo-url> agentdesk
cd agentdesk
pnpm install
cp .env.example .env      # then fill in the values (see below)
pnpm db:up                # start Postgres and Redis in Docker
pnpm db:migrate           # create the database tables
pnpm dev                  # web app on http://localhost:3000
pnpm dev:worker           # background worker (second terminal)
```

In `.env`, keep the local `DATABASE_URL` and `REDIS_URL`, set `BETTER_AUTH_SECRET` to a random string (`openssl rand -base64 32`), and add your `GOOGLE_GENERATIVE_AI_API_KEY`.

Then sign up, add an agent, add a task like `Create a task called "Write tests"` and click **Run**.

### Useful commands

| Command | What it does |
|---|---|
| `pnpm dev` | Start the web app |
| `pnpm dev:worker` | Start the background worker |
| `pnpm typecheck` | Type-check every package |
| `pnpm db:up` / `pnpm db:down` | Start / stop Postgres and Redis |
| `pnpm db:generate` | Write a migration after changing the schema |
| `pnpm db:migrate` | Apply migrations to the database |
| `pnpm db:studio` | Browse the database in your browser |

## Project structure

```
apps/
  web/        Next.js app: board, run pages, Server Actions, SSE routes
  worker/     Background worker: queue consumer, agent loop, tools, sweeper
packages/
  db/         Drizzle schema and migrations
  shared/     The contract between web and worker: queue name, job data,
              Redis channel names, live event types
docker-compose.yml   Local Postgres and Redis
```

## Status

| Week | Goal | |
|---|---|---|
| 1 | Sign-up, workspace, task board saved to Postgres | ✅ done |
| 2 | Agent runs in the background worker and saves its steps | ✅ done |
| 3 | Live trace, live board and approval gate | ✅ done |
| 4 | Deployed to production | ✅ done |
| 4 | CI with typecheck, lint and tests | ✅ done |
| 4 | Agent-loop tests with a mocked model, run in CI | ✅ done |
| 4 | Demo GIF and daily run limit | ✅ done |

### Later
Team invites and roles, agent roles (e.g. a read-only researcher), drag-and-drop board, more tools (code sandbox, opening PRs), policy files, running one task on several models and comparing them, record-and-replay testing.

---

Built in public over 4 weeks, starting 9 December 2026.
