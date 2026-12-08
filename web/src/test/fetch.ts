import { vi } from "vitest";
import type { ChatEvent, SourceRef } from "../api.ts";

export type FetchHandler = (url: string, init?: RequestInit) => Response | Promise<Response>;

/** Replaces global fetch for one test; vitest's restoreMocks/unstubGlobals cleanup undoes it. */
export function stubFetch(handler: FetchHandler) {
  const fn = vi.fn((input: string | URL | Request, init?: RequestInit) => handler(String(input), init));
  vi.stubGlobal("fetch", fn);
  return fn;
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export function encodeEvent(event: ChatEvent): string {
  const { type, ...data } = event;
  return `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** An SSE response whose events the test pushes one at a time. */
export function controllableSse() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  const encoder = new TextEncoder();
  return {
    response: new Response(body, { headers: { "Content-Type": "text/event-stream" } }),
    push: (event: ChatEvent) => controller.enqueue(encoder.encode(encodeEvent(event))),
    close: () => controller.close(),
  };
}

/** A complete SSE response, split into small chunks to exercise the incremental parser. */
export function sseResponse(events: ChatEvent[], chunkSize = 7): Response {
  const text = events.map(encodeEvent).join("");
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += chunkSize) controller.enqueue(bytes.slice(i, i + chunkSize));
      controller.close();
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}

export const backupsSource: SourceRef = {
  n: 1,
  chunkId: "c1",
  documentId: "d1",
  documentTitle: "GC-7 Handbook",
  headingPath: ["Maintenance", "Backups"],
  text: "Configuration backups run nightly at 02:00 and are kept for 30 days.",
};

export const storageSource: SourceRef = {
  n: 2,
  chunkId: "c2",
  documentId: "d1",
  documentTitle: "GC-7 Handbook",
  headingPath: ["Maintenance", "Storage"],
  text: "Backups are stored on the controller's SD card.",
};

export const sources: SourceRef[] = [backupsSource, storageSource];
