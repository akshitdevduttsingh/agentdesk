import { Suspense } from "react";
import { asc, db, eq, tasks } from "@agentdesk/db";
import { requireWorkspace } from "@/lib/require-workspace";
import { createTask } from "./actions";
import { COLUMNS } from "./columns";
import { StatusSelect } from "./status-select";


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

  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold">{workspace.name}</h1>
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
                  <li key={task.id} className="rounded bg-white p-2 shadow-sm">
                     <p>{task.title}</p>
                     <StatusSelect taskId={task.id} status={task.status} />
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