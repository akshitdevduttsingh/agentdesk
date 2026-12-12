"use client";

import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";

export function SignOutButton() {
  const router = useRouter();

  async function handleSignOut() {
    await authClient.signOut(); // deletes the session row + clears the cookie
    router.refresh(); // re-run the server part of the page → shows logged-out view
  }

  return (
    <button onClick={handleSignOut} className="w-fit rounded border px-3 py-1">
      Sign out
    </button>
  );
}