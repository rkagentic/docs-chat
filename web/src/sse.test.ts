import { describe, expect, it } from "vitest";
import { readSse, SseParser } from "./sse.ts";

describe("SseParser", () => {
  it("parses events split at arbitrary chunk boundaries", () => {
    const text = 'event: delta\ndata: {"text":"Hel"}\n\nevent: delta\ndata: {"text":"lo"}\n\n';
    const parser = new SseParser();
    const messages = [...text].flatMap((char) => parser.push(char));
    expect(messages).toEqual([
      { event: "delta", data: '{"text":"Hel"}' },
      { event: "delta", data: '{"text":"lo"}' },
    ]);
  });

  it("handles CRLF line endings, including a CR/LF pair split across chunks", () => {
    const parser = new SseParser();
    expect(parser.push("event: done\r")).toEqual([]);
    expect(parser.push("\ndata: {}\r\n\r")).toEqual([]);
    expect(parser.push("\n")).toEqual([{ event: "done", data: "{}" }]);
  });

  it("ignores comments (heartbeats), joins multi-line data and defaults the event name", () => {
    const parser = new SseParser();
    const messages = parser.push(": keep-alive\n\ndata: line one\ndata: line two\n\n");
    expect(messages).toEqual([{ event: "message", data: "line one\nline two" }]);
  });

  it("strips exactly one space after the colon and ignores unknown fields", () => {
    const parser = new SseParser();
    expect(parser.push("id: 7\nretry: 100\ndata:  padded\n\n")).toEqual([{ event: "message", data: " padded" }]);
  });

  it("does not dispatch an event without data", () => {
    expect(new SseParser().push("event: meta\n\n")).toEqual([]);
  });
});

describe("readSse", () => {
  it("decodes multi-byte characters split across chunks", async () => {
    const bytes = new TextEncoder().encode('event: delta\ndata: {"text":"café ☕"}\n\n');
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    });
    const messages = [];
    for await (const message of readSse(body)) messages.push(message);
    expect(messages).toEqual([{ event: "delta", data: '{"text":"café ☕"}' }]);
  });
});
