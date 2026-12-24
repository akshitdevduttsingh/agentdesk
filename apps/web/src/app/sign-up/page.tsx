"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";
import { fullPageLoad } from "@/lib/full-page-load";

export default function SignUpPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault(); // stop the browser from reloading the page
    setLoading(true);
    setMessage("");

    const { error } = await authClient.signUp.email({ name, email, password });

    if (error) {
      setLoading(false);
      setMessage(`❌ ${error.message ?? "Sign-up failed"}`);
      return;
    }
    fullPageLoad("/board"); // signing up also signs you in
  }

  return (
    <main className="mx-auto mt-24 max-w-sm p-6">
      <h1 className="mb-6 text-2xl font-semibold">Create your AgentDesk account</h1>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <input
          className="rounded border p-2"
          placeholder="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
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
          placeholder="Password (min 8 characters)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          minLength={8}
          required
        />
        <button
          className="rounded bg-black p-2 text-white disabled:opacity-50"
          disabled={loading}
        >
          {loading ? "Creating account..." : "Sign up"}
        </button>
      </form>
      {message && <p className="mt-4">{message}</p>}
    </main>
  );
}