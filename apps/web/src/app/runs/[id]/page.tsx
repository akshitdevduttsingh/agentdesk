import { Suspense } from "react";
import { notFound } from "next/navigation";
import Link from "next/link";
import { and, approvals, asc, db, eq, runs, steps, tasks, type Step } from "@agentdesk/db";
import { requireWorkspace } from "@/lib/require-workspace";
import { LiveRefresh } from "./live-refresh";
import { decideApproval } from "./action";

export default function RunPage({ params }: PageProps<"/runs/[id]">) {
  return (
    <main className="mx-auto max-w-3xl p-6">
      <Link href="/board" className="text-sm opacity-60">
        ← Back to board
      </Link>
      {/* params + the session cookie are request data → inside Suspense */}
      <Suspense fallback={<p className="mt-4">Loading run…</p>}>
        <RunTrace params={params} />
      </Suspense>
    </main>
  );
}

// A uuid looks like 8-4-4-4-12 hex characters.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function RunTrace({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // Postgres throws on a malformed uuid → show 404 instead of a crash.
  if (!UUID.test(id)) notFound();

  const { workspace } = await requireWorkspace();

  // IDOR check: the run must belong to a task in MY workspace.
  const [run] = await db
    .select({
      id: runs.id,
      status: runs.status,
      model: runs.model,
      totalTokens: runs.totalTokens,
      error: runs.error,
      startedAt: runs.startedAt,
      endedAt: runs.endedAt,
      taskTitle: tasks.title,
    })
    .from(runs)
    .innerJoin(tasks, eq(tasks.id, runs.taskId))
    .where(and(eq(runs.id, id), eq(tasks.workspaceId, workspace.id)));
  if (!run) notFound();

  const trace = await db.select().from(steps).where(eq(steps.runId, run.id)).orderBy(asc(steps.seq));
  const pending = await db
    .select()
    .from(approvals)
    .where(and(eq(approvals.runId, run.id), eq(approvals.status, "pending")));

  const seconds =
    run.startedAt && run.endedAt
      ? ((run.endedAt.getTime() - run.startedAt.getTime()) / 1000).toFixed(1)
      : null;

  return (
    <>
      <h1 className="mt-4 text-2xl font-semibold">{run.taskTitle}</h1>
      <p className="mt-1 text-sm opacity-70">
        {run.status} · {run.model} · {run.totalTokens} tokens
        {seconds && ` · ${seconds}s`}
      </p>
      {(run.status === "queued" || run.status === "running" || run.status === "awaiting_approval") && (
        <LiveRefresh runId={run.id} />
      )}
      {run.error && <p className="mt-3 rounded bg-red-100 p-3 text-red-800">Error: {run.error}</p>}
        {pending.map((approval) => (
        <div
          key={approval.id}
          className="mt-4 rounded border-2 border-amber-400 bg-amber-50 p-4 text-gray-900">
          <p className="font-semibold">
            ⚠️ The agent wants to run <code>{approval.toolName}</code>
          </p>
          <pre className="mt-2 overflow-x-auto rounded bg-white p-2 text-xs">
            {JSON.stringify(approval.input, null, 2)}
          </pre>
          <div className="mt-3 flex gap-2">
            {/* .bind pre-fills the arguments: each button sends its own decision */}
            <form action={decideApproval.bind(null, approval.id, true)}>
              <button className="rounded bg-green-600 px-4 py-1 text-white">Approve</button>
            </form>
            <form action={decideApproval.bind(null, approval.id, false)}>
              <button className="rounded bg-red-600 px-4 py-1 text-white">Deny</button>
            </form>
          </div>
        </div>
      ))}

      <ol className="mt-6 flex flex-col gap-3 border-l-2 border-gray-300 pl-4">
        {trace.map((step) => (
          <li key={step.id}>
            <StepView step={step} />
          </li>
        ))}
        {trace.length === 0 && <li className="opacity-60">No steps yet.</li>}
      </ol>
    </>
  );
}

// One trace step. The payload's shape depends on the step type.
function StepView({ step }: { step: Step }) {
  const toolName = String(step.payload.toolName ?? "");
  const label = `#${step.seq}${step.tokens ? ` · ${step.tokens} tokens` : ""}`;

  switch (step.type) {
    case "tool_call":
      return (
        <div>
          <p className="font-medium">🔧 Called {toolName} <span className="text-xs opacity-50">{label}</span></p>
          <pre className="mt-1 overflow-x-auto rounded bg-gray-100 p-2 text-xs text-gray-900">
            {JSON.stringify(step.payload.input, null, 2)}
          </pre>
        </div>
      );
    case "tool_result":
      return (
        <details>
          <summary className="cursor-pointer font-medium">
            📦 Result from {toolName} <span className="text-xs opacity-50">{label}</span>
          </summary>
          <pre className="mt-1 max-h-80 overflow-auto rounded bg-gray-100 p-2 text-xs text-gray-900">
            {JSON.stringify(step.payload.output, null, 2)}
          </pre>
        </details>
      );
    case "message":
      return (
        <div>
          <p className="font-medium">💬 Answer <span className="text-xs opacity-50">{label}</span></p>
          <p className="mt-1 whitespace-pre-wrap">{String(step.payload.text ?? "")}</p>
        </div>
      );
    default:
      return (
        <div>
          <p className="font-medium">{step.type} <span className="text-xs opacity-50">{label}</span></p>
          <pre className="mt-1 text-xs">{JSON.stringify(step.payload, null, 2)}</pre>
        </div>
      );
  }
}