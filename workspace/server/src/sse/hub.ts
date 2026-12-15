import type { Response } from "express";

export interface SseClient {
  id: string;
  slug: string; // project slug or "*"
  res: Response;
}

class SseHub {
  private clients = new Map<string, SseClient>();
  private seq = 0;

  subscribe(slug: string, res: Response): string {
    const id = `sse-${++this.seq}-${Date.now().toString(36)}`;
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    res.write(`event: connected\ndata: ${JSON.stringify({ id, slug, ts: Date.now() })}\n\n`);
    this.clients.set(id, { id, slug, res });

    const keepalive = setInterval(() => {
      if (!this.clients.has(id)) {
        clearInterval(keepalive);
        return;
      }
      try {
        res.write(`: keepalive ${Date.now()}\n\n`);
      } catch {
        clearInterval(keepalive);
        this.clients.delete(id);
      }
    }, 20_000);

    res.on("close", () => {
      clearInterval(keepalive);
      this.clients.delete(id);
    });

    return id;
  }

  broadcast(slug: string, event: string, payload: unknown): void {
    const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const [id, client] of this.clients.entries()) {
      if (client.slug === "*" || client.slug === slug) {
        try {
          client.res.write(data);
        } catch {
          this.clients.delete(id);
        }
      }
    }
  }
}

export const sseHub = new SseHub();
