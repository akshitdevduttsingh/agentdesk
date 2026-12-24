import { Suspense } from "react";
import Link from "next/link";
import { requireWorkspace } from "@/lib/require-workspace";
import { COLUMNS } from "./columns";
import { StatusSelect } from "./status-select";
import { agents, asc, db, desc, runs, eq, tasks } from "@agentdesk/db";
import { createAgent, createTask } from "./actions";
import { MODELS } from "./models";
import { RunWithAgent } from "./run-with-agent";
import { LiveBoard } from "./live-board";

export default function BoardPage() {
  return (
    <main className="p-6">
      {/* Reads the session cookie → must be inside Suspense */}
      <Suspense fallback={<p>Loading board…</p>}>
        <Board />
      </Suspense>
    </main>
  );
}

async function Board() {
  const { workspace } = await requireWorkspace();

  // ONE query: every task in this workspace, in board order.
  const rows = await db
    .select()
    .from(tasks)
    .where(eq(tasks.workspaceId, workspace.id))
    .orderBy(asc(tasks.position), asc(tasks.createdAt));

  const agentRows = await db
    .select()
    .from(agents)
    .where(eq(agents.workspaceId, workspace.id))
    .orderBy(asc(agents.createdAt));
  // Send the browser ONLY what it needs: id + name. Not system prompts etc.
  const agentOptions = agentRows.map((agent) => ({ id: agent.id, name: agent.name }));
  // Every run in this workspace, newest first. Keep the FIRST one per task
  // = that task's latest run. (A run has no workspace_id, so join to tasks.)
  const runRows = await db
    .select({ id: runs.id, taskId: runs.taskId })
    .from(runs)
    .innerJoin(tasks, eq(tasks.id, runs.taskId))
    .where(eq(tasks.workspaceId, workspace.id))
    .orderBy(desc(runs.createdAt));
  const latestRun = new Map<string, string>(); // taskId → runId
  for (const run of runRows) {
    if (!latestRun.has(run.taskId)) latestRun.set(run.taskId, run.id);
  }
  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold">{workspace.name}</h1>
      {/* Listen while a run is in flight: working OR waiting for a human (the
          approval may come from another tab). Idle boards keep no stream open. */}
      {rows.some((task) => task.status === "running" || task.status === "needs_approval") && (
        <LiveBoard />
      )}
      <details className="mb-4 max-w-2xl rounded border p-3 text-sm">
        <summary className="cursor-pointer font-medium">What can I ask an agent to do?</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>{'Search for "message queue" on Wikipedia and summarise it'}</li>
          <li>Read the GitHub repo vercel/next.js and explain what it does</li>
          <li>{'Create a task called "Write tests" (it asks for your approval first)'}</li>
        </ul>
        <p className="mt-2 opacity-70">
          Agents cannot browse the live web or remember earlier runs, and answers can be wrong. Please
          do not enter private information. Limit: 10 runs per day.
        </p>
      </details>
      <form action={createTask} className="mb-6 flex max-w-md gap-2">
        <input
          name="title"
          placeholder="New task title"
          required
          maxLength={200}
          className="flex-1 rounded border p-2"
        />
        <button className="rounded bg-black px-4 text-white">Add task</button>
      </form>
      <section className="mb-6 max-w-md">
        <h2 className="mb-2 font-semibold">Agents</h2>
        <ul className="mb-2 text-sm">
          {agentRows.map((agent) => (
            <li key={agent.id}>
              🤖 {agent.name} <span className="opacity-60">({agent.model})</span>
            </li>
          ))}
          {agentRows.length === 0 && <li className="opacity-60">No agents yet</li>}
        </ul>
        <form action={createAgent} className="flex gap-2">
          <input
            name="name"
            placeholder="Agent name"
            required
            maxLength={60}
            className="flex-1 rounded border p-2"
          />
          <select name="model" className="rounded border p-2">
            {MODELS.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label}
              </option>
            ))}
          </select>
          <button className="rounded bg-black px-4 text-white">Add agent</button>
        </form>
      </section>
      <div className="grid grid-cols-4 gap-4">
        {COLUMNS.map((column) => {
          // Split the rows into this column's tasks.
          const columnTasks = rows.filter((task) => task.status === column.status);
          return (
            <section key={column.status} className="rounded bg-gray-100 p-3 text-gray-900">
              <h2 className="mb-3 font-semibold">
                {column.title} ({columnTasks.length})
              </h2>
              <ul className="flex flex-col gap-2">
                {columnTasks.map((task) => (
                  <li key={task.id} className="rounded-xl border-2 border-gray-300 bg-white p-3 shadow-sm">
                    {/* Top box: the question / task */}
                    <div className="rounded-lg border border-gray-300 px-3 py-2 text-center font-medium">
                      {task.title}
                    </div>
                    {task.agentId && (
                      <p className="mt-2 text-center text-xs opacity-60">
                        🤖 {agentRows.find((agent) => agent.id === task.agentId)?.name ?? "Deleted agent"}
                      </p>
                    )}
                    {/* Bottom row: View run box + status box, side by side */}
                    <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                      {latestRun.has(task.id) ? (
                        <Link
                          href={`/runs/${latestRun.get(task.id)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-center rounded-lg border border-gray-300 px-2 py-1 hover:bg-gray-50"
                        >
                          View run ↗
                        </Link>
                      ) : (
                        <span className="flex items-center justify-center rounded-lg border border-dashed border-gray-300 px-2 py-1 opacity-50">
                          No run yet
                        </span>
                      )}
                      <StatusSelect
                        taskId={task.id}
                        status={task.status}
                        className="w-full rounded-lg border border-gray-300 bg-white px-2 py-1 text-center disabled:opacity-50"
                      />
                    </div>
                    {task.status === "todo" && <RunWithAgent taskId={task.id} agents={agentOptions} />}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}