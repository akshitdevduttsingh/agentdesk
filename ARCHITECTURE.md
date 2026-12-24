# AgentDesk architecture

This document explains how AgentDesk is put together and **why** each choice was made. Everything described here is built and running in production, except where it says "not built".

## The problem that shapes everything

An agent run is not a normal web request:

- **It's long.** One run makes many AI calls and tool calls and can take minutes.
- **It can stop and wait.** A risky action pauses the run until a person approves it, which could take an hour.
- **It must be watched live.** Every step should appear in the browser as it happens.

Serverless web functions (like Next.js on Vercel) are built for short request → response work. They have time limits, and nothing stays awake between requests to pick up background work. So AgentDesk splits the work in two: a **web app** for everything the user clicks, and a separate, always-on **worker** that runs the agents.

## Components

```mermaid
flowchart LR
    B[Browser] -- "clicks, forms" --> W[Web app<br/>Next.js on Vercel]
    W -- "live steps (SSE)" --> B
    W -- "1. enqueue job" --> Q[(Redis<br/>queue + pub/sub)]
    Q -- "2. job" --> K[Worker<br/>Node.js on Railway]
    K -- "3. publish event" --> Q
    Q -- "4. event" --> W
    W <--> P[(Postgres)]
    K <--> P
    K --> L[Gemini API]
    K --> T[Tools:<br/>Wikipedia, GitHub, create task]
```

| Component | Job | Why this choice |
|---|---|---|
| **Web app** (`apps/web`) | Pages, sign-in, the board, approve/deny buttons, live-update streams (SSE) | Next.js gives pages and API routes in one TypeScript app |
| **Worker** (`apps/worker`) | Takes jobs from the queue, runs the agent loop, re-queues lost runs | An always-on process can listen for jobs and has no request time limit |
| **Postgres** | Permanent record: users, tasks, runs, steps, approvals | Relational data with real foreign keys; JSONB for flexible step payloads |
| **Redis** | Job queue (BullMQ) and pub/sub for live updates | One small service covers both "hand work to the worker" and "tell browsers something happened" |

## Lifecycle of one run

```mermaid
sequenceDiagram
    actor U as User
    participant W as Web app
    participant DB as Postgres
    participant R as Redis
    participant K as Worker
    participant AI as Gemini

    U->>W: Click Run
    W->>W: Check ownership and daily run limit
    W->>DB: Create run (queued), task = running
    W->>R: Add job (run id only)
    W-->>U: Returns at once
    R->>K: Job
    K->>DB: Load run, task and agent
    loop Agent loop (at most 8 steps)
        K->>AI: Conversation so far
        AI-->>K: Answer or tool call
        K->>K: Run the tool, if it is safe
        K->>DB: Save the steps
        K->>R: Publish "something changed"
        R-->>W: Event
        W-->>U: Event (SSE), page re-reads Postgres
    end
    alt A risky tool was requested
        K->>DB: Save conversation and approval, run = awaiting_approval
        Note over K: The job ends. The worker is free for other runs.
        U->>W: Approve or Deny
        W->>DB: Save decision, add it to the conversation, run = queued
        W->>R: Add job (same run id)
        R->>K: Job: continue from the saved conversation
    else Finished
        K->>DB: run = succeeded, task = done
    end
```

Three ideas carry this design:

- **Save first, then announce.** The worker writes to Postgres before it publishes to Redis. The event holds no step data. It only tells the browser to read the page again, so a missed event can't leave wrong data behind.
- **Pausing means saving, not waiting.** When a run needs approval, the whole model conversation is stored on the run and the job ends. A person can take hours to decide without blocking the worker.
- **The database is the truth and the queue is only delivery.** A job contains just the run id. Once a minute, a sweeper finds runs that have been `queued` for over a minute and adds them again. The job id is the run id, so adding one twice is harmless.

### When something goes wrong

| Problem | What happens |
|---|---|
| The model call throws (rate limit, bad key) | The run becomes `failed` with the reason saved, and the task goes back to To do |
| A tool gets an HTTP error | The error is returned to the model as the tool's result, so it can react |
| A queued job is lost | The sweeper queues the run again |
| Two people decide at the same moment | The approval row is locked, so only the first decision counts |
| The browser misses an event | It reads the page again when the stream reconnects |

## Data model

```mermaid
erDiagram
    users ||--o{ memberships : "belongs to"
    workspaces ||--o{ memberships : has
    users ||--o{ workspaces : creates
    workspaces ||--o{ agents : has
    workspaces ||--o{ tasks : has
    agents |o--o{ tasks : "assigned to"
    tasks ||--o{ runs : "attempted by"
    agents |o--o{ runs : performs
    runs ||--o{ steps : records
    runs ||--o{ approvals : "waits for"
    users |o--o{ approvals : decides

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
    runs {
        uuid id PK
        uuid task_id FK
        uuid agent_id FK "nullable"
        run_status status
        text model "snapshot"
        jsonb messages "saved conversation"
        integer total_tokens
        text error
    }
    steps {
        uuid id PK
        uuid run_id FK
        integer seq
        step_type type
        jsonb payload
        integer tokens
    }
    approvals {
        uuid id PK
        uuid run_id FK
        text tool_name
        jsonb input
        approval_status status
        text decided_by FK "nullable"
        timestamp decided_at
    }
```

- A **run** is one attempt at a task. A **step** is one entry in its timeline. An **approval** records who allowed or denied a risky tool call, and when.
- Better Auth adds three more tables: `sessions`, `accounts` (which holds the password hash) and `verifications`. They are left out of the diagram.

Rules the database enforces itself, so bad data can't get in even if the app has a bug:

- Statuses are enums. A task can only be `todo`, `running`, `needs_approval` or `done`.
- Emails are unique, and a user can join a workspace only once (the composite primary key).
- `(run_id, seq)` is unique, so two steps in a run can't claim the same place in the timeline.
- Deleting a workspace **cascades**: its agents, tasks, runs, steps, approvals and memberships go too.
- Deleting an agent **sets `agent_id` to null** on its tasks and runs: the history is kept.
- An index on `(workspace_id, status)` keeps the board's main query fast.

## Key decisions

**Separate worker instead of doing everything in Next.js.** Agent runs are slow and unpredictable, and serverless functions have time limits. Trade-off: one more service to deploy. That cost is worth paying.

**Monorepo (pnpm workspaces).** Web and worker must agree on the database schema and the shape of jobs and events. Sharing `packages/db` and `packages/shared` in one repo means a single change updates both, and the compiler catches mismatches.

**Server-Sent Events instead of WebSockets.** Live updates only flow one way (server → browser). SSE does exactly that over plain HTTP and reconnects by itself. WebSockets (two-way) would only be needed for features like live cursors, which are out of scope.

**A real `agent_id` foreign key instead of a generic "assignee".** A pair like `assignee_type` + `assignee_id` can point at two different tables, so the database can't check it. Core only assigns tasks to agents, so a real foreign key gives integrity for free.

**`risky_tools` list on the agent instead of a policy engine.** A list of tool names that need approval covers the core feature. The decision is a pure function ([policy.ts](apps/worker/src/policy.ts)), so it's easy to test. A full rules engine is not built.

**Daily run limits counted in Postgres.** The demo is public and every run uses a shared Gemini quota, so a workspace gets 10 runs in 24 hours and the whole demo gets 50. Counting existing rows needs no extra table or reset job. Trade-off: two clicks at the same instant could go slightly over the limit, which is fine for a demo.

**The model is passed into the agent loop.** `runAgent` receives its model and its publish function. Production passes Gemini and Redis; tests pass a scripted fake model and use a real Postgres.

**Drizzle ORM with committed migrations.** The schema is TypeScript, so queries are type-checked. Every database change is a SQL file in `packages/db/migrations`, reviewed and versioned like code.

## Repository layout

```
apps/web          Next.js app
apps/worker       Worker: queue consumer + agent loop
packages/db       Drizzle schema, client, migrations
packages/shared   Queue name, channel names and event types
```
