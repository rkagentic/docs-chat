import { pino } from "pino";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { ChatService, REFUSAL_ANSWER } from "../../src/answer/chat.ts";
import { AnswerModelError } from "../../src/answer/model.ts";
import { NOT_IN_DOCUMENTS_ANSWER } from "../../src/answer/prompt.ts";
import { createApp } from "../../src/app.ts";
import { DocumentService } from "../../src/ingest/service.ts";
import { Retriever } from "../../src/retrieval/retriever.ts";
import { HashingEmbedder } from "../helpers/hashing-embedder.ts";
import {
  MemoryChunkRepository,
  MemoryConversationRepository,
  MemoryDocumentRepository,
} from "../helpers/memory-stores.ts";
import { ScriptedAnswerModel } from "../helpers/scripted-model.ts";
import { parseSse } from "../helpers/sse.ts";

const HANDBOOK = `# Ops Handbook

## Backups

Backups run every night and are kept for thirty days.

## Billing

Invoices are emailed on the first business day of each month.
`;

type Script = ConstructorParameters<typeof ScriptedAnswerModel>[0];

function setup(script: Script = ["Backups are kept for thirty days [1]."]) {
  const logger = pino({ level: "silent" });
  const documents = new MemoryDocumentRepository();
  const chunks = new MemoryChunkRepository();
  const conversations = new MemoryConversationRepository();
  const embedder = new HashingEmbedder();
  const answerModel = new ScriptedAnswerModel(script);
  const retrieval = { topK: 3, candidates: 10, minRelevance: 0.2 };
  const documentService = new DocumentService({
    documents,
    chunks,
    embedder,
    chunking: { maxChars: 400, overlapChars: 50 },
    logger,
  });
  const retriever = new Retriever(chunks, embedder, { candidates: retrieval.candidates });
  const chat = new ChatService({ retriever, conversations, answerModel, retrieval, historyTurns: 6, logger });
  const app = createApp({
    documents,
    documentService,
    conversations,
    retriever,
    chat,
    logger,
    retrieval,
    maxUploadBytes: 10_000,
    info: { llmProvider: answerModel.provider, llmModel: answerModel.model, embeddingModel: embedder.modelId },
  });
  return { app, documents, chunks, conversations, documentService, answerModel };
}

async function uploadHandbook(ctx: ReturnType<typeof setup>) {
  const res = await request(ctx.app).post("/api/documents").attach("file", Buffer.from(HANDBOOK), "handbook.md");
  await ctx.documentService.idle();
  return res;
}

describe("health and routing", () => {
  it("reports the configured models", async () => {
    const res = await request(setup().app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: "ok",
      llm: { provider: "scripted", model: "scripted-test-model" },
      embeddingModel: "test-hashing",
    });
  });

  it("returns JSON 404 for unknown API routes and 400 for malformed JSON", async () => {
    const { app } = setup();
    expect((await request(app).get("/api/nope")).body).toEqual({ error: "Not found" });
    const bad = await request(app).post("/api/search").set("content-type", "application/json").send("{oops");
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("Malformed JSON body");
  });
});

describe("documents", () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => {
    ctx = setup();
  });

  it("accepts a Markdown upload, then ingests it to ready with chunks", async () => {
    const res = await uploadHandbook(ctx);
    expect(res.status).toBe(202);
    expect(res.body.duplicate).toBe(false);
    expect(res.body.document).toMatchObject({ filename: "handbook.md", title: "Ops Handbook", status: "pending" });

    const doc = await request(ctx.app).get(`/api/documents/${res.body.document.id}`);
    expect(doc.body.document).toMatchObject({ status: "ready", chunkCount: 2, error: null });
    expect(ctx.chunks.chunks.map((c) => c.headingPath)).toEqual([
      ["Ops Handbook", "Backups"],
      ["Ops Handbook", "Billing"],
    ]);

    const list = await request(ctx.app).get("/api/documents");
    expect(list.body.documents).toHaveLength(1);
    expect(list.body.documents[0]).not.toHaveProperty("content");
  });

  it("reports an identical re-upload as a duplicate", async () => {
    await uploadHandbook(ctx);
    const again = await request(ctx.app).post("/api/documents").attach("file", Buffer.from(HANDBOOK), "copy.md");
    expect(again.status).toBe(200);
    expect(again.body.duplicate).toBe(true);
    expect(ctx.documents.records.size).toBe(1);
  });

  it("rejects missing files, unsupported types, empty files and oversized files", async () => {
    const { app } = ctx;
    expect((await request(app).post("/api/documents")).status).toBe(400);

    const pdf = await request(app).post("/api/documents").attach("file", Buffer.from("%PDF-1.7"), "a.pdf");
    expect(pdf.status).toBe(415);
    expect(pdf.body.error).toMatch(/Unsupported file type/);

    const empty = await request(app).post("/api/documents").attach("file", Buffer.from("  \n"), "empty.md");
    expect(empty.status).toBe(400);

    const big = await request(app).post("/api/documents").attach("file", Buffer.alloc(20_000, "a"), "big.txt");
    expect(big.status).toBe(413);
  });

  it("validates ids, returns 404 for unknown documents, and deletes documents with their chunks", async () => {
    const { app } = ctx;
    expect((await request(app).get("/api/documents/not-an-id")).status).toBe(400);
    expect((await request(app).get(`/api/documents/${"a".repeat(24)}`)).status).toBe(404);

    const id = (await uploadHandbook(ctx)).body.document.id as string;
    expect(ctx.chunks.chunks.length).toBeGreaterThan(0);
    expect((await request(app).delete(`/api/documents/${id}`)).status).toBe(204);
    expect(ctx.chunks.chunks).toHaveLength(0);
    expect((await request(app).delete(`/api/documents/${id}`)).status).toBe(404);
  });
});

describe("search", () => {
  it("validates the body", async () => {
    const { app } = setup();
    const empty = await request(app).post("/api/search").send({ query: "  " });
    expect(empty.status).toBe(400);
    expect(empty.body.details[0].path).toBe("query");
    expect((await request(app).post("/api/search").send({ query: "x", mode: "fuzzy" })).status).toBe(400);
    expect((await request(app).post("/api/search").send({ query: "x", limit: 500 })).status).toBe(400);
  });

  it.each(["vector", "keyword", "hybrid"] as const)("returns the matching chunk first in %s mode", async (mode) => {
    const ctx = setup();
    await uploadHandbook(ctx);
    const res = await request(ctx.app).post("/api/search").send({ query: "how long are backups kept", mode });
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe(mode);
    expect(res.body.results[0].headingPath).toEqual(["Ops Handbook", "Backups"]);
    if (mode === "hybrid") {
      expect(res.body.results[0]).toMatchObject({ vectorRank: 1, keywordRank: 1 });
    }
  });
});

describe("chat", () => {
  it("streams meta, sources, deltas and a done event with resolved citations", async () => {
    const ctx = setup(["Backups are kept ", "for thirty days [1]."]);
    await uploadHandbook(ctx);

    const res = await request(ctx.app).post("/api/chat").send({ message: "How long are backups kept?" });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/event-stream/);

    const events = parseSse(res.text);
    expect(events.map((e) => e.event)).toEqual(["meta", "sources", "delta", "delta", "done"]);
    const sources = events[1]?.data.sources as { n: number; headingPath: string[] }[];
    expect(sources[0]).toMatchObject({ n: 1, headingPath: ["Ops Handbook", "Backups"] });

    const done = events.at(-1)?.data;
    expect(done).toMatchObject({
      answer: "Backups are kept for thirty days [1].",
      grounded: true,
      stopReason: "end_turn",
    });
    expect(((done?.citations ?? []) as { n: number }[]).map((c) => c.n)).toEqual([1]);

    const conversationId = events[0]?.data.conversationId as string;
    const saved = await request(ctx.app).get(`/api/conversations/${conversationId}`);
    expect(saved.body.conversation.turns.map((t: { role: string }) => t.role)).toEqual(["user", "assistant"]);
    expect(saved.body.conversation.turns[1].citations).toHaveLength(1);
  });

  it("sends earlier turns to the model for follow-up questions", async () => {
    const ctx = setup(["Thirty days [1]."]);
    await uploadHandbook(ctx);
    const first = parseSse(
      (await request(ctx.app).post("/api/chat").send({ message: "How long are backups kept?" })).text,
    );
    const conversationId = first[0]?.data.conversationId as string;

    const second = await request(ctx.app)
      .post("/api/chat")
      .send({ message: "And how often do they run?", conversationId });
    expect(parseSse(second.text).at(-1)?.event).toBe("done");

    const followUp = ctx.answerModel.requests[1];
    expect(followUp?.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(followUp?.messages[1]?.content).toBe("Thirty days.");
    expect(String(followUp?.messages[2]?.content)).toMatch(/Question: And how often do they run\?$/);
  });

  it("answers 'not in the documents' without calling the model when nothing relevant is found", async () => {
    const ctx = setup();
    await uploadHandbook(ctx);
    const res = await request(ctx.app).post("/api/chat").send({ message: "Which volcano erupted in 1815?" });
    const events = parseSse(res.text);
    expect(events.find((e) => e.event === "sources")?.data.sources).toEqual([]);
    expect(events.at(-1)?.data).toMatchObject({ answer: NOT_IN_DOCUMENTS_ANSWER, grounded: false, citations: [] });
    expect(ctx.answerModel.requests).toHaveLength(0);
  });

  it("marks an answer without citations as not grounded", async () => {
    const ctx = setup(["The documents don't cover that."]);
    await uploadHandbook(ctx);
    const events = parseSse(
      (await request(ctx.app).post("/api/chat").send({ message: "Are backups encrypted?" })).text,
    );
    expect(events.at(-1)?.data).toMatchObject({ grounded: false, citations: [] });
  });

  it("replaces partial output with a notice when the model refuses", async () => {
    const ctx = setup(() => ({ chunks: ["Partial "], stopReason: "refusal" }));
    await uploadHandbook(ctx);
    const events = parseSse(
      (await request(ctx.app).post("/api/chat").send({ message: "How long are backups kept?" })).text,
    );
    expect(events.at(-1)?.data).toMatchObject({ answer: REFUSAL_ANSWER, stopReason: "refusal", grounded: false });
  });

  it("emits an error event when the model fails", async () => {
    const ctx = setup(() => ({ chunks: [], error: new AnswerModelError("Claude is rate limiting requests.") }));
    await uploadHandbook(ctx);
    const events = parseSse(
      (await request(ctx.app).post("/api/chat").send({ message: "How long are backups kept?" })).text,
    );
    expect(events.at(-1)).toEqual({ event: "error", data: { message: "Claude is rate limiting requests." } });
  });

  it("validates the message and the conversation id", async () => {
    const { app } = setup();
    expect((await request(app).post("/api/chat").send({ message: "" })).status).toBe(400);
    expect((await request(app).post("/api/chat").send({ message: "hi", conversationId: "123" })).status).toBe(400);
    const missing = await request(app)
      .post("/api/chat")
      .send({ message: "hi", conversationId: "b".repeat(24) });
    expect(missing.status).toBe(404);
  });
});
