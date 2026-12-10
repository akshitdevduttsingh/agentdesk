# AgentDesk

**A control room for AI agents.** Assign tasks to agents on a board, watch every step they take stream live, and approve risky actions before they run.

> 🚧 **Work in progress**: built in public over 4 weeks (started 9 Dec 2026). See [Status](#status).

<!-- TODO: replace with a GIF of the demo once the live trace works -->

## The demo in 60 seconds

1. Create a task and assign it to an agent.
2. The agent starts working in the background. Each thought and tool call appears **live** in a timeline.
3. The agent tries a **risky** action and **stops to ask permission**.
4. You click **Approve**, and it carries on.

## Features

### Core (in progress)
- **Sign-up and workspace**: email sign-up; each user gets a workspace.
- **Task board**: To do / Running / Needs approval / Done.
- **AI agent with tools**: an LLM with tool calling (web search, read a GitHub repo).
- **Background worker and job queue**: agent runs happen outside the web server, so they can take minutes.
- **Live trace**: every step streams to the browser in real time.
- **Approval gate**: tools marked risky pause the run until a human approves or rejects.

### Later
Team invites and roles, drag-and-drop board, more tools (code sandbox, opening PRs), pause/edit/resume, policy files, multiplayer presence, running one task on several models and comparing them, record-and-replay testing.

## Tech stack

| Layer | Choice |
|---|---|
| Language | TypeScript (strict) everywhere |
| Web app | Next.js 16 (App Router), React 19, Tailwind CSS |
| Database | PostgreSQL + Drizzle ORM |
| Auth | Better Auth |
| Background jobs | BullMQ on Redis |
| Live updates | Server-Sent Events + Redis pub/sub |
| AI | Vercel AI SDK |
| Testing | Vitest, Playwright |
| Deploy | Vercel (web), Railway (worker), Neon (Postgres), Upstash (Redis) |

How the pieces fit together, and why each was chosen: **[ARCHITECTURE.md](ARCHITECTURE.md)**.

## Run it locally

**You need:** Node.js 26+, pnpm 12, Docker Desktop.

```bash
git clone <this-repo-url> agentdesk
cd agentdesk
pnpm install
cp .env.example .env      # local database and Redis addresses
pnpm db:up                # start Postgres and Redis in Docker
pnpm db:migrate           # create the database tables
pnpm dev                  # web app on http://localhost:3000
pnpm dev:worker           # background worker (second terminal)
```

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
  web/        Next.js app: pages, API routes, the board and live trace UI
  worker/     Background worker: job queue consumer and the agent loop
packages/
  db/         Database schema (Drizzle) and migrations
  shared/     Types shared by web and worker (e.g. the agent event type)
docker-compose.yml   Local Postgres and Redis
```

## Status

| Week | Goal | |
|---|---|---|
| 1 | Sign-up, workspace, task board saved to Postgres | 🔨 in progress: monorepo and database schema done |
| 2 | Agent runs in the background worker and saves its steps | ⏳ |
| 3 | Live trace and approval gate | ⏳ |
| 4 | Deployed demo, tests in CI | ⏳ |

---

A learning project inspired by the wave of AI agent tooling startups in 2026.
