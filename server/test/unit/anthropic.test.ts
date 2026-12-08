/**
 * Runs the real Anthropic SDK against a stubbed `fetch`, so request building and stream parsing
 * are exercised without network access or API cost.
 */
import Anthropic from "@anthropic-ai/sdk";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { AnthropicAnswerModel } from "../../src/answer/anthropic.ts";
import { type AnswerEvent, AnswerModelError } from "../../src/answer/model.ts";

const logger = pino({ level: "silent" });

function sse(events: object[]): string {
  return events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

function messageStream(blocks: object[][], stopReason = "end_turn", model = "claude-opus-5-5"): string {
  const events: object[] = [
    {
      type: "message_start",
      message: {
        id: "msg_test",
        type: "message",
        role: "assistant",
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 1 },
      },
    },
  ];
  blocks.forEach((blockEvents, index) => {
    for (const e of blockEvents) events.push({ ...e, index });
    events.push({ type: "content_block_stop", index });
  });
  events.push(
    { type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 12 } },
    { type: "message_stop" },
  );
  return sse(events);
}

const textBlock = (...parts: string[]) => [
  { type: "content_block_start", content_block: { type: "text", text: "" } },
  ...parts.map((text) => ({ type: "content_block_delta", delta: { type: "text_delta", text } })),
];

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

function client(respond: () => Response, captured: Captured[] = []): Anthropic {
  return new Anthropic({
    apiKey: "test-key-not-real",
    maxRetries: 0,
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      captured.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return respond();
    },
  });
}

const sseResponse = (body: string) =>
  new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });

async function collect(stream: AsyncIterable<AnswerEvent>): Promise<AnswerEvent[]> {
  const events: AnswerEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

const request = { system: "system prompt", messages: [{ role: "user" as const, content: "Question?" }] };
const options = {
  model: "claude-opus-5-5",
  effort: "medium" as const,
  maxTokens: 64_000,
  fallbacks: "default" as const,
};

describe("AnthropicAnswerModel", () => {
  it("streams text deltas and sends the configured model, effort and fallback opt-in", async () => {
    const captured: Captured[] = [];
    const model = new AnthropicAnswerModel(
      client(() => sseResponse(messageStream([textBlock("Backups run ", "nightly [1].")])), captured),
      options,
      logger,
    );

    const events = await collect(model.stream(request));

    expect(events).toEqual([
      { type: "text", text: "Backups run " },
      { type: "text", text: "nightly [1]." },
      { type: "done", stopReason: "end_turn", model: "claude-opus-5-5" },
    ]);
    const [call] = captured;
    expect(call?.url).toContain("/v1/messages");
    expect(call?.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(call?.body).toMatchObject({
      model: "claude-opus-5-5",
      max_tokens: 64_000,
      stream: true,
      system: "system prompt",
      messages: request.messages,
      output_config: { effort: "medium" },
      fallbacks: "default",
    });
    expect(call?.body).not.toHaveProperty("thinking");
  });

  it("omits the fallback beta when fallbacks are off", async () => {
    const captured: Captured[] = [];
    const model = new AnthropicAnswerModel(
      client(() => sseResponse(messageStream([textBlock("ok")])), captured),
      { ...options, fallbacks: "off" },
      logger,
    );
    await collect(model.stream(request));
    expect(captured[0]?.body).not.toHaveProperty("fallbacks");
    expect(captured[0]?.headers.get("anthropic-beta") ?? "").not.toContain("server-side-fallback");
  });

  it("reports a server-side fallback and the model that finished the answer", async () => {
    const fallback = [
      {
        type: "content_block_start",
        content_block: { type: "fallback", from: { model: "claude-opus-5-5" }, to: { model: "claude-opus-5" } },
      },
    ];
    const model = new AnthropicAnswerModel(
      client(() => sseResponse(messageStream([fallback, textBlock("Answer [1].")], "end_turn", "claude-opus-5"))),
      options,
      logger,
    );
    const events = await collect(model.stream(request));
    expect(events).toEqual([
      { type: "fallback", from: "claude-opus-5-5", to: "claude-opus-5" },
      { type: "text", text: "Answer [1]." },
      { type: "done", stopReason: "end_turn", model: "claude-opus-5" },
    ]);
  });

  it("passes a refusal stop reason through", async () => {
    const model = new AnthropicAnswerModel(
      client(() => sseResponse(messageStream([], "refusal"))),
      options,
      logger,
    );
    const events = await collect(model.stream(request));
    expect(events.at(-1)).toEqual({ type: "done", stopReason: "refusal", model: "claude-opus-5-5" });
  });

  it("maps API errors to user-safe AnswerModelErrors", async () => {
    const unauthorized = () =>
      new Response(
        JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }),
        { status: 401, headers: { "content-type": "application/json" } },
      );
    const model = new AnthropicAnswerModel(client(unauthorized), options, logger);
    const error = await collect(model.stream(request)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AnswerModelError);
    expect((error as AnswerModelError).message).toMatch(/credentials/);
    expect((error as AnswerModelError).status).toBe(401);
  });

  it("maps rate limiting to a retry-later message", async () => {
    const limited = () =>
      new Response(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "slow down" } }), {
        status: 429,
        headers: { "content-type": "application/json" },
      });
    const model = new AnthropicAnswerModel(client(limited), options, logger);
    const error = (await collect(model.stream(request)).catch((e: unknown) => e)) as AnswerModelError;
    expect(error.status).toBe(429);
    expect(error.message).toMatch(/rate limiting/);
  });
});
