import Link from "next/link";
import { headers } from "next/headers";
import { Suspense } from "react";
import { auth } from "@/lib/auth";
import { SignOutButton } from "./sign-out-button";
import { getUserWorkspace } from "@/lib/workspaces"; 

export default function Home() {
  return (
    <main className="mx-auto mt-24 max-w-sm p-6">
      <h1 className="mb-6 text-2xl font-semibold">AgentDesk</h1>
      {/* The session depends on each request's cookie → must be inside Suspense */}
      <Suspense fallback={<p>Checking session…</p>}>
        <UserStatus />
      </Suspense>
    </main>
  );
}

// A SERVER component: runs on the server for every request.
async function UserStatus() {
  // Pass the request's headers (which include the cookie) to Better Auth.
  const session = await auth.api.getSession({ headers: await headers() });
  

  if (!session) {
    return (
      <div className="flex gap-4">
        <Link href="/sign-in" className="underline">Sign in</Link>
        <Link href="/sign-up" className="underline">Sign up</Link>
      </div>
    );
  }
  const workspace = await getUserWorkspace(session.user.id);

  return (
    <div className="flex flex-col gap-3">
      <p>
        Logged in as <strong>{session.user.name}</strong> ({session.user.email})
      </p>
      <p>
        Workspace: <strong>{workspace?.name ?? "No workspace yet"}</strong>
      </p>
      <Link href="/board" className="underline">Open board →</Link>
      <SignOutButton />
    </div>
  );
}