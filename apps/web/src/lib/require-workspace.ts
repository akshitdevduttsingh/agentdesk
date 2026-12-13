import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "./auth";
import { getUserWorkspace } from "./workspaces";

// Use at the top of any page or action that needs a logged-in user + workspace.
// Not logged in → sent to /sign-in. No workspace → sent home.
export async function requireWorkspace() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/sign-in");

  const workspace = await getUserWorkspace(session.user.id);
  if (!workspace) redirect("/");

  return { user: session.user, workspace };
}