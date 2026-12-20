import { workspaceChannel } from "@agentdesk/shared";
import { auth } from "@/lib/auth";
import { channelStream } from "@/lib/sse";
import { getUserWorkspace } from "@/lib/workspaces";

// GET /api/board/events — streams status changes for the signed-in user's
// workspace, so an open board can refresh itself.
export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const workspace = await getUserWorkspace(session.user.id);
  if (!workspace) return new Response("Not found", { status: 404 });

  // No id in the URL to check: the channel comes from the SESSION, so a user
  // can only ever hear their own workspace.
  return channelStream(request, workspaceChannel(workspace.id));
}
