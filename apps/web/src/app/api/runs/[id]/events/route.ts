import { Redis } from "ioredis";
import { and, db, eq, runs, tasks } from "@agentdesk/db";
import { runChannel } from "@agentdesk/shared";
import { auth } from "@/lib/auth";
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

  const url = process.env.REDIS_URL;
  if (!url) return new Response("REDIS_URL is not set", { status: 500 });

  // One subscriber connection per open page. A subscribed connection can
  // only listen, so it can't be shared with the queue.
  const subscriber = new Redis(url);
  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      // SSE format: "data: <text>" followed by a blank line = one event.
      const write = (text: string) => {
        if (!closed) controller.enqueue(encoder.encode(text));
      };

      subscriber.on("message", (_channel, message) => write(`data: ${message}\n\n`));
      await subscriber.subscribe(runChannel(run.id));

      // Tell the browser we're listening. Anything that happened BEFORE this
      // moment was missed, so the browser re-reads once on "ready".
      write(`data: ${JSON.stringify({ type: "ready" })}\n\n`);

      // Proxies cut "silent" connections. A comment line (starts with ":")
      // every 25s keeps it alive; EventSource ignores it.
      const ping = setInterval(() => write(": ping\n\n"), 25_000);

      // Tab closed / navigated away → stop listening and free the connection.
      request.signal.addEventListener("abort", () => {
        closed = true;
        clearInterval(ping);
        void subscriber.quit();
        controller.close();
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}