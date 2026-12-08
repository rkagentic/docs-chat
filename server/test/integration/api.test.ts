import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ChatService } from "../../src/answer/chat.ts";
import { FAKE_ANSWER_PREFIX, FakeAnswerModel } from "../../src/answer/fake.ts";
import { createApp } from "../../src/app.ts";
import { DocumentService } from "../../src/ingest/service.ts";
import { Retriever } from "../../src/retrieval/retriever.ts";
import { parseSse } from "../helpers/sse.ts";
import { createIntegrationContext, type IntegrationContext, readCorpusFile } from "./context.ts";

describe("API against MongoDB Atlas Local with the fake answer model", () => {
  let ctx: IntegrationContext;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    ctx = await createIntegrationContext();
    const documentService = new DocumentService({
      documents: ctx.documents,
      chunks: ctx.chunks,
      embedder: ctx.embedder,
      chunking: ctx.config.chunking,
      logger: ctx.logger,
    });
    const retriever = new Retriever(ctx.chunks, ctx.embedder, { candidates: ctx.config.retrieval.candidates });
    const answerModel = new FakeAnswerModel();
    const chat = new ChatService({
      retriever,
      conversations: ctx.conversations,
      answerModel,
      retrieval: ctx.config.retrieval,
      historyTurns: ctx.config.historyTurns,
      logger: ctx.logger,
    });
    app = createApp({
      documents: ctx.documents,
      documentService,
      conversations: ctx.conversations,
      retriever,
      chat,
      logger: ctx.logger,
      retrieval: ctx.config.retrieval,
      maxUploadBytes: ctx.config.maxUploadBytes,
      info: { llmProvider: answerModel.provider, llmModel: answerModel.model, embeddingModel: ctx.embedder.modelId },
    });
  });

  afterAll(async () => {
    await ctx?.close();
  });

  it("uploads, ingests, searches and answers with citations", async () => {
    const upload = await request(app)
      .post("/api/documents")
      .attach("file", await readCorpusFile("06-maintenance.md"), "06-maintenance.md");
    expect(upload.status).toBe(202);
    const id = upload.body.document.id as string;

    let status = "pending";
    for (let i = 0; i < 120 && (status === "pending" || status === "processing"); i++) {
      await new Promise((r) => setTimeout(r, 250));
      status = (await request(app).get(`/api/documents/${id}`)).body.document.status;
    }
    expect(status).toBe("ready");

    const search = await request(app)
      .post("/api/search")
      .send({ query: "Which battery does a sensor pod use?", mode: "hybrid", limit: 3 });
    expect(search.status).toBe(200);
    expect(search.body.results[0].headingPath).toContain("Replacing a pod battery");

    const chat = await request(app).post("/api/chat").send({ message: "Which battery does a sensor pod use?" });
    const events = parseSse(chat.text);
    expect(events[0]?.data).toMatchObject({ provider: "fake" });
    const done = events.at(-1);
    expect(done?.event).toBe("done");
    expect(String(done?.data.answer)).toMatch(new RegExp(`^\\${FAKE_ANSWER_PREFIX}`));
    expect(((done?.data.citations ?? []) as unknown[]).length).toBeGreaterThan(0);
    expect(done?.data.grounded).toBe(true);

    const offTopic = parseSse(
      (await request(app).post("/api/chat").send({ message: "How do I make sourdough bread?" })).text,
    );
    expect(offTopic.at(-1)?.data.grounded).toBe(false);
  });
});
