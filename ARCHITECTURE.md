# AgentDesk architecture

This document explains how AgentDesk is put together and **why** each choice was made. Parts marked *(planned)* aren't built yet.

## The problem that shapes everything

An agent run is not a normal web request:

- **It's long.** One run makes many AI calls and tool calls and can take minutes.
- **It can stop and wait.** A risky action pauses the run until a person approves it, which could take an hour.
- **It must be watched live.** Every step should appear in the browser as it happens.

Serverless web functions (like Next.js on Vercel) are built for short request → response work. They have time limits and can't keep a run alive while waiting for a human. So AgentDesk splits the work in two: a **web app** for everything the user clicks, and a separate, always-on **worker** that runs the agents.

## Components

```mermaid
flowchart LR
    B[Browser] -- "clicks, forms" --> W[Web app<br/>Next.js on Vercel]
    W -- "live steps (SSE)" --> B
    W -- "1. enqueue job" --> Q[(Redis<br/>queue + pub/sub)]
    Q -- "2. job" --> K[Worker<br/>Node.js on Railway]
    K -- "3. publish step" --> Q
    Q -- "4. step event" --> W
    W <--> P[(Postgres)]
    K <--> P
    K --> L[LLM API]
    K --> T[Tools:<br/>web search, GitHub]
```

| Component | Job | Why this choice |
|---|---|---|
| **Web app** (`apps/web`) | Pages, sign-in, the board, approve/reject buttons, streaming steps to the browser | Next.js gives pages and API routes in one TypeScript app |
| **Worker** (`apps/worker`) | Takes jobs from the queue and runs the agent loop | A long-running process has no time limit and can wait for approvals |
| **Postgres** | Permanent record: users, tasks, runs, steps, approvals | Relational data with real foreign keys; JSONB for flexible step payloads |
| **Redis** | Job queue (BullMQ) *(planned)* and pub/sub for live updates *(planned)* | One small service covers both "hand work to the worker" and "tell browsers something happened" |

## Lifecycle of one run *(planned, Weeks 2–3)*

```mermaid
sequenceDiagram
    actor U as User
    participant W as Web app
    participant R as Redis
    participant K as Worker
    participant DB as Postgres
    participant AI as LLM

    U->>W: Assign task to agent
    W->>DB: Insert run (status: queued)
    W->>R: Enqueue job
    W-->>U: OK (returns immediately)
    R->>K: Job: run #42
    loop Agent loop
        K->>AI: Task + steps so far
        AI-->>K: Call tool X
        alt X is in agent's risky_tools
            K->>DB: Save approval request, run = awaiting_approval
            K->>R: Publish step
            R-->>W: Step event
            W-->>U: "Needs approval" (SSE)
            U->>W: Approve
            W->>R: Resume run #42
        end
        K->>K: Run tool X
        K->>DB: Save step
        K->>R: Publish step
        R-->>W: Step event
        W-->>U: New step in timeline (SSE)
    end
    K->>DB: run = succeeded
```

Key idea: **every step is saved to Postgres first, then announced through Redis.** If a browser misses a live message, it reloads the steps from Postgres, so nothing is lost. Each step has a `seq` number so the browser can put steps in order and ignore duplicates.

## Data model

Built so far (Week 1):

```mermaid
erDiagram
    users ||--o{ memberships : "belongs to"
    workspaces ||--o{ memberships : has
    users ||--o{ workspaces : creates
    workspaces ||--o{ agents : has
    workspaces ||--o{ tasks : has
    agents |o--o{ tasks : "assigned to"

    users {
        text id PK
        text email UK
        text name
        boolean email_verified
    }
    workspaces {
        uuid id PK
        text name
        text created_by FK
    }
    memberships {
        text user_id PK, FK
        uuid workspace_id PK, FK
    }
    agents {
        uuid id PK
        uuid workspace_id FK
        text model
        text_array tools
        text_array risky_tools
    }
    tasks {
        uuid id PK
        uuid workspace_id FK
        uuid agent_id FK "nullable"
        task_status status
        integer position
    }
```

*(Planned)* `runs` (one attempt at a task), `steps` (each thought or tool call in a run), `approvals` (each approve/reject decision), plus Better Auth's session tables.

Rules the database enforces itself, so bad data can't get in even if the app has a bug:

- `task_status` is an enum: only `todo`, `running`, `needs_approval`, `done`.
- Emails are unique, and a user can join a workspace only once (the composite primary key).
- Deleting a workspace **cascades**: its agents, tasks and memberships go too.
- Deleting an agent **sets its tasks' `agent_id` to null**: tasks are un-assigned, not lost.
- An index on `(workspace_id, status)` keeps the board's main query fast.

## Key decisions

**Separate worker instead of doing everything in Next.js.** Agent runs are long and pause for humans; serverless functions time out. Trade-off: one more service to deploy. That cost is worth paying.

**Monorepo (pnpm workspaces).** Web and worker must agree on the database schema and the shape of agent events. Sharing `packages/db` and `packages/shared` in one repo means a single change updates both, and the compiler catches mismatches.

**Server-Sent Events instead of WebSockets.** Live updates only flow one way (server → browser). SSE does exactly that over plain HTTP and reconnects by itself. WebSockets (two-way) would only be needed for features like live cursors, which are out of scope.

**A real `agent_id` foreign key instead of a generic "assignee".** A pair like `assignee_type` + `assignee_id` can point at two different tables, so the database can't check it. Core only assigns tasks to agents, so a real foreign key gives integrity for free.

**`risky_tools` list on the agent instead of a policy engine.** A list of tool names that need approval covers the core feature. A full rules engine (YAML policies) is in the Later list.

**Drizzle ORM with committed migrations.** The schema is TypeScript, so queries are type-checked. Every database change is a SQL file in `packages/db/migrations`, reviewed and versioned like code.

## Repository layout

```
apps/web          Next.js app
apps/worker       Worker: queue consumer + agent loop
packages/db       Drizzle schema, client, migrations
packages/shared   Shared types (AgentEvent union)
```
