"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Mounted only while a run is in flight (running or needs_approval). Listens to this workspace's status
// events and re-renders the board on each one ("notify, then refetch").
// When nothing is in flight any more, the board stops rendering this
// component → the stream closes → no idle connection on Vercel.
export function LiveBoard() {
  const router = useRouter();

  useEffect(() => {
    const source = new EventSource("/api/board/events");
    // Every event (including the first "ready") = "go re-read the board".
    source.onmessage = () => router.refresh();
    return () => source.close();
  }, [router]);

  return <p className="mb-4 text-xs font-medium text-green-600">● Live</p>;
}
