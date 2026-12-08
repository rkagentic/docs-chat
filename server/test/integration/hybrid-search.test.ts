import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DocumentService } from "../../src/ingest/service.ts";
import { Retriever } from "../../src/retrieval/retriever.ts";
import { collections, ensureIndexes, TEXT_INDEX, VECTOR_INDEX } from "../../src/store/mongo.ts";
import { createIntegrationContext, type IntegrationContext, readCorpusFile } from "./context.ts";

describe("MongoDB Atlas Local: ingest -> hybrid search", () => {
  let ctx: IntegrationContext;
  let service: DocumentService;
  let retriever: Retriever;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    ctx = await createIntegrationContext();
    service = new DocumentService({
      documents: ctx.documents,
      chunks: ctx.chunks,
      embedder: ctx.embedder,
      chunking: ctx.config.chunking,
      logger: ctx.logger,
    });
    retriever = new Retriever(ctx.chunks, ctx.embedder, { candidates: 20 });
    for (const file of ["03-watering.md", "05-troubleshooting.md", "07-account-billing.md"]) {
      const { document } = await service.submit(file, await readCorpusFile(file));
      ids[file] = document.id;
    }
    await service.idle();
  });

  afterAll(async () => {
    await ctx?.close();
  });

  it("creates both search indexes, queryable, and is idempotent", async () => {
    const indexes = await collections(ctx.db).chunks.listSearchIndexes().toArray();
    const byName = Object.fromEntries(indexes.map((i) => [i.name, i]));
    expect(byName[VECTOR_INDEX]).toMatchObject({ type: "vectorSearch", queryable: true });
    expect(byName[TEXT_INDEX]).toMatchObject({ type: "search", queryable: true });
    await expect(ensureIndexes(ctx.db, ctx.embedder.dimensions, ctx.logger, 30_000)).resolves.toBeUndefined();
  });

  it("refuses to start when the vector index has a different dimension", async () => {
    await expect(ensureIndexes(ctx.db, ctx.embedder.dimensions + 1, ctx.logger, 30_000)).rejects.toThrow(/dimensions/);
  });

  it("marks documents ready with their chunk counts once searchable", async () => {
    const docs = await ctx.documents.list();
    expect(docs).toHaveLength(3);
    for (const doc of docs) {
      expect(doc.status).toBe("ready");
      expect(doc.chunkCount).toBeGreaterThan(3);
    }
    const stored = await collections(ctx.db).chunks.countDocuments();
    expect(stored).toBe(docs.reduce((n, d) => n + d.chunkCount, 0));
  });

  it("finds an exact error code with keyword search", async () => {
    const { results } = await retriever.search("E-214", { mode: "keyword", limit: 3 });
    expect(results[0]?.headingPath.at(-1)).toBe("E-214: Valve stuck open");
    expect(results[0]?.keywordScore).toBeGreaterThan(0);
  });

  it("finds a paraphrased question with vector search and reports cosine scores", async () => {
    const { results, bestVectorScore } = await retriever.search("How much rain cancels an outdoor watering run?", {
      mode: "vector",
      limit: 3,
    });
    expect(results[0]?.headingPath.at(-1)).toBe("Rain skip");
    expect(bestVectorScore).toBeGreaterThan(0.3);
    expect(bestVectorScore).toBeLessThanOrEqual(1);
  });

  it("fuses both lists in hybrid mode", async () => {
    const { results } = await retriever.search("What does error E-214 mean?", { mode: "hybrid", limit: 5 });
    const top = results[0];
    expect(top?.headingPath.at(-1)).toBe("E-214: Valve stuck open");
    expect(top?.vectorRank).not.toBeNull();
    expect(top?.keywordRank).not.toBeNull();
    for (let i = 1; i < results.length; i++) {
      expect(results[i - 1]?.score).toBeGreaterThanOrEqual(results[i]?.score ?? 0);
    }
  });

  it("removes a deleted document's chunks from search", async () => {
    const id = ids["07-account-billing.md"] ?? "";
    expect(await service.delete(id)).toBe(true);
    expect(await collections(ctx.db).chunks.countDocuments({})).toBeGreaterThan(0);
    // The search indexes catch up asynchronously; poll briefly.
    let leaked = true;
    for (let i = 0; i < 40 && leaked; i++) {
      const { results } = await retriever.search("refund within 14 days", { mode: "hybrid", limit: 10 });
      leaked = results.some((r) => r.documentId === id);
      if (leaked) await new Promise((r) => setTimeout(r, 250));
    }
    expect(leaked).toBe(false);
  });
});
