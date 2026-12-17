    "use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// While a run is in progress: listen to its SSE stream and re-render the
// page on every event. The server re-reads the trace from Postgres, so the
// browser never has to build steps itself ("notify, then refetch").
export function LiveRefresh({ runId }: { runId: string }) {
  const router = useRouter();

  useEffect(() => {
    // EventSource = the browser's built-in SSE client. It sends the session
    // cookie (same site) and reconnects by itself if the connection drops.
    const source = new EventSource(`/api/runs/${runId}/events`);

    source.onmessage = (event) => {
      router.refresh(); // re-run the server component → fresh trace from the DB

      const data = JSON.parse(event.data) as { type: string; status?: string };
      if (data.type === "status" && (data.status === "succeeded" || data.status === "failed")) {
        source.close(); // finished: nothing more will come
      }
    };

    // Cleanup: leaving the page closes the stream (and, on the server,
    // the abort handler frees the Redis connection).
    return () => source.close();
  }, [runId, router]);

  return <p className="mt-2 text-xs font-medium text-green-600">● Live</p>;
}