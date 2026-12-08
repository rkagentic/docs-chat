/** One dispatched Server-Sent Events message. */
export interface SseMessage {
  event: string;
  data: string;
}

/**
 * Incremental parser for the text/event-stream format (WHATWG HTML, "Server-sent events").
 * Feed it decoded text in arbitrary chunks; it returns the messages completed by each chunk.
 * Only `event` and `data` fields matter here; `id`, `retry` and comment lines are ignored.
 */
export class SseParser {
  private buffer = "";
  private eventType = "";
  private dataLines: string[] = [];

  push(chunk: string): SseMessage[] {
    this.buffer += chunk;
    const messages: SseMessage[] = [];
    const lineEnd = /\r\n|\r|\n/g;
    let start = 0;
    for (let match = lineEnd.exec(this.buffer); match; match = lineEnd.exec(this.buffer)) {
      // A trailing "\r" may be the first half of "\r\n" split across chunks: wait for more input.
      if (match[0] === "\r" && match.index === this.buffer.length - 1) break;
      const message = this.processLine(this.buffer.slice(start, match.index));
      if (message) messages.push(message);
      start = lineEnd.lastIndex;
    }
    this.buffer = this.buffer.slice(start);
    return messages;
  }

  /** Call at end of stream. Per the spec, an event without its terminating blank line is dropped. */
  end(): void {
    this.buffer = "";
    this.eventType = "";
    this.dataLines = [];
  }

  private processLine(line: string): SseMessage | null {
    if (line === "") {
      if (this.dataLines.length === 0) {
        this.eventType = "";
        return null;
      }
      const message = { event: this.eventType || "message", data: this.dataLines.join("\n") };
      this.eventType = "";
      this.dataLines = [];
      return message;
    }
    if (line.startsWith(":")) return null;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") this.eventType = value;
    else if (field === "data") this.dataLines.push(value);
    return null;
  }
}

/** Reads a fetch response body as a stream of SSE messages. */
export async function* readSse(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<SseMessage> {
  const parser = new SseParser();
  const decoder = new TextDecoder();
  const reader = body.getReader();
  try {
    while (!signal?.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      yield* parser.push(decoder.decode(value, { stream: true }));
    }
    yield* parser.push(decoder.decode());
  } finally {
    parser.end();
    reader.releaseLock();
  }
}
