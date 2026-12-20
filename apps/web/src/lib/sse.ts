import { Redis } from "ioredis";

// Turn ONE Redis pub/sub channel into a Server-Sent Events response.
// Used by the run page (run:<id>) and the board (workspace:<id>).
// Callers do the auth + ownership checks FIRST, then pick the channel:
// the browser never chooses which channel it listens to.
export function channelStream(request: Request, channel: string): Response {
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
      await subscriber.subscribe(channel);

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
