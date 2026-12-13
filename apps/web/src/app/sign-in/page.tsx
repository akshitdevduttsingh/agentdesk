"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/auth-client";

export default function SignInPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault(); // stop the browser from reloading the page
    setLoading(true);
    setMessage("");

    const { error } = await authClient.signIn.email({ email, password });

    setLoading(false);
    if (error) {
      setMessage(`❌ ${error.message ?? "Sign-in failed"}`);
    } else {
      router.push("/"); // go to home page after logined 
    }
  }

  return (
    <main className="mx-auto mt-24 max-w-sm p-6">
      <h1 className="mb-6 text-2xl font-semibold">Sign in to AgentDesk account</h1>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <input
          className="rounded border p-2"
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <input
          className="rounded border p-2"
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <button
          className="rounded bg-black p-2 text-white disabled:opacity-50"
          disabled={loading}
        >
          {loading ? "Signing account..." : "Sign in"}
        </button>
      </form>
      {message && <p className="mt-4">{message}</p>}
    </main>
  );
}