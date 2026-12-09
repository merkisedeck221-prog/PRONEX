import type { ComboEvent } from "./types";

/**
 * Flux SSE (text/event-stream) du Combiné. Module pur, testé.
 * Chaque événement : `event: <type>` + `data: <json>` ; un commentaire `: ping`
 * régulier garde la connexion ouverte derrière les proxys pendant les appels IA.
 */

export const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-store, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
} as const;

export function sseChunk(event: ComboEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

/** Lit un flux SSE déjà découpé en blocs (navigateur, tests) : renvoie les événements complets et le reste. */
export function parseSseBuffer(buffer: string): { events: ComboEvent[]; rest: string } {
  const blocks = buffer.split("\n\n");
  const rest = blocks.pop() ?? "";
  const events: ComboEvent[] = [];
  for (const block of blocks) {
    const data = block
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => line.slice(6))
      .join("\n");
    if (!data) continue;
    try {
      events.push(JSON.parse(data) as ComboEvent);
    } catch {
      // Bloc illisible ignoré : la page relit la version en fin de flux.
    }
  }
  return { events, rest };
}

export interface SseChannel {
  stream: ReadableStream<Uint8Array>;
  send: (event: ComboEvent) => void;
  close: () => void;
  /** Vrai si le navigateur a fermé la connexion (la génération continue côté serveur). */
  readonly cancelled: boolean;
}

export function createSseChannel(pingMs = 10_000): SseChannel {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let closed = false;
  let cancelled = false;
  let ping: ReturnType<typeof setInterval> | null = null;

  const write = (text: string) => {
    if (closed || !controller) return;
    try {
      controller.enqueue(encoder.encode(text));
    } catch {
      closed = true;
    }
  };
  const stop = () => {
    if (ping) clearInterval(ping);
    ping = null;
  };

  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      write(": ok\n\n");
      if (pingMs > 0) ping = setInterval(() => write(": ping\n\n"), pingMs);
    },
    cancel() {
      cancelled = true;
      closed = true;
      stop();
    },
  });

  return {
    stream,
    send: (event) => write(sseChunk(event)),
    close: () => {
      stop();
      if (closed) return;
      closed = true;
      try {
        controller?.close();
      } catch {
        // déjà fermé
      }
    },
    get cancelled() {
      return cancelled;
    },
  };
}
