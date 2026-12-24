"use client";

import { authClient } from "@/lib/auth-client";
import { fullPageLoad } from "@/lib/full-page-load";

export function SignOutButton() {
  async function handleSignOut() {
    await authClient.signOut(); // deletes the session row + clears the cookie
    fullPageLoad("/");
  }

  return (
    <button onClick={handleSignOut} className="w-fit rounded border px-3 py-1">
      Sign out
    </button>
  );
}