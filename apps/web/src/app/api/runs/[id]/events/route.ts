import { and, db, eq, runs, tasks } from "@agentdesk/db";
import { runChannel } from "@agentdesk/shared";
import { auth } from "@/lib/auth";
import { channelStream } from "@/lib/sse";
import { getUserWorkspace } from "@/lib/workspaces";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// GET /api/runs/:id/events — a never-ending response that streams this run's
// live-trace events to the browser (Server-Sent Events).
export async function GET(request: Request, ctx: RouteContext<"/api/runs/[id]/events">) {
  const { id } = await ctx.params;
  if (!UUID.test(id)) return new Response("Not found", { status: 404 });

  // An API answers with status codes, not redirects to a sign-in page.
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const workspace = await getUserWorkspace(session.user.id);
  if (!workspace) return new Response("Not found", { status: 404 });

  // IDOR check, same as the run page: the run must be in MY workspace.
  const [run] = await db
    .select({ id: runs.id })
    .from(runs)
    .innerJoin(tasks, eq(tasks.id, runs.taskId))
    .where(and(eq(runs.id, id), eq(tasks.workspaceId, workspace.id)));
  if (!run) return new Response("Not found", { status: 404 });

  return channelStream(request, runChannel(run.id));
}
