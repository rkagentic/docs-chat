/**
 * Offline retrieval evaluation: ingests the sample corpus into a scratch database on the local
 * Atlas deployment, runs the labeled questions through vector-only, keyword-only and hybrid
 * search, and prints recall@k and MRR. No LLM is called.
 *
 *   npm run eval:retrieval            (from the repo root, with `docker compose up -d mongo`)
 *   npm run eval:retrieval -- --json results.json
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { loadConfig } from "../config.ts";
import { TransformersEmbedder } from "../embeddings/transformers.ts";
import { DocumentService } from "../ingest/service.ts";
import { createLogger } from "../logger.ts";
import { Retriever, type SearchMode } from "../retrieval/retriever.ts";
import {
  collections,
  connectMongo,
  ensureIndexes,
  MongoChunkRepository,
  MongoDocumentRepository,
} from "../store/mongo.ts";
import { mean, recallAtK, reciprocalRank } from "./metrics.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const evalDir = path.resolve(here, "../../../eval");
const K_VALUES = [1, 3, 5, 10] as const;
const MAX_K = 10;
const MODES: SearchMode[] = ["vector", "keyword", "hybrid"];

const questionFile = z.object({
  questions: z.array(
    z.object({
      id: z.string(),
      question: z.string(),
      relevant: z.array(z.object({ file: z.string(), section: z.string() })).min(1),
    }),
  ),
  unanswerable: z.array(z.object({ id: z.string(), question: z.string() })).default([]),
});

const key = (file: string, section: string) => `${file}#${section}`;
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;

async function main(): Promise<void> {
  const jsonFlag = process.argv.indexOf("--json");
  const jsonOut = jsonFlag !== -1 ? process.argv[jsonFlag + 1] : undefined;

  const config = loadConfig();
  const logger = createLogger(process.env.EVAL_LOG_LEVEL ?? "warn");
  const dbName = process.env.EVAL_MONGODB_DB ?? "docs_chat_eval";
  if (dbName === config.mongo.dbName) {
    throw new Error(`EVAL_MONGODB_DB (${dbName}) must differ from MONGODB_DB: the eval drops its database`);
  }

  const labels = questionFile.parse(JSON.parse(await readFile(path.join(evalDir, "questions.json"), "utf8")));
  const corpusDir = path.join(evalDir, "corpus");
  const files = (await readdir(corpusDir)).filter((f) => f.endsWith(".md")).sort();

  const embedder = new TransformersEmbedder(config.embedding);
  await embedder.init();
  const client = await connectMongo(config.mongo.uri);
  try {
    const db = client.db(dbName);
    await db.dropDatabase();
    await ensureIndexes(db, embedder.dimensions, logger, config.mongo.searchIndexTimeoutMs);
    const { documents: docsCollection, chunks: chunksCollection } = collections(db);
    const documents = new MongoDocumentRepository(docsCollection);
    const chunks = new MongoChunkRepository(chunksCollection);
    const service = new DocumentService({ documents, chunks, embedder, chunking: config.chunking, logger });

    const fileByDocumentId = new Map<string, string>();
    for (const file of files) {
      const { document } = await service.submit(file, await readFile(path.join(corpusDir, file)));
      fileByDocumentId.set(document.id, file);
    }
    await service.idle();
    const ingested = await documents.list();
    const failed = ingested.filter((d) => d.status !== "ready");
    if (failed.length > 0) throw new Error(`Ingestion failed for: ${failed.map((d) => d.filename).join(", ")}`);
    const chunkCount = ingested.reduce((n, d) => n + d.chunkCount, 0);

    const retriever = new Retriever(chunks, embedder, { candidates: Math.max(config.retrieval.candidates, MAX_K) });

    const perMode: Record<string, { recall: Record<number, number[]>; rr: number[] }> = {};
    const perQuestion: Record<string, Record<string, { firstRelevantRank: number | null }>> = {};
    for (const mode of MODES) {
      perMode[mode] = { recall: Object.fromEntries(K_VALUES.map((k) => [k, []])), rr: [] };
    }

    for (const q of labels.questions) {
      const relevant = new Set(q.relevant.map((r) => key(r.file, r.section)));
      perQuestion[q.id] = {};
      for (const mode of MODES) {
        const { results } = await retriever.search(q.question, { mode, limit: MAX_K });
        const ranked = results.map((r) => {
          const file = fileByDocumentId.get(r.documentId) ?? "";
          return r.headingPath.map((section) => key(file, section)).filter((k) => relevant.has(k));
        });
        const stats = perMode[mode];
        if (!stats) continue;
        for (const k of K_VALUES) stats.recall[k]?.push(recallAtK(relevant, ranked, k));
        const rr = reciprocalRank(relevant, ranked);
        stats.rr.push(rr);
        const questionStats = perQuestion[q.id];
        if (questionStats) questionStats[mode] = { firstRelevantRank: rr === 0 ? null : Math.round(1 / rr) };
      }
    }

    // Relevance gate used by the chat endpoint: answer only if the best vector hit is similar enough.
    const threshold = config.retrieval.minRelevance;
    const bestScore = async (question: string) =>
      (await retriever.search(question, { mode: "vector", limit: 1 })).bestVectorScore ?? -1;
    const answerableScores = await Promise.all(labels.questions.map((q) => bestScore(q.question)));
    const unanswerableScores = await Promise.all(labels.unanswerable.map((q) => bestScore(q.question)));

    const rows = MODES.map((mode) => {
      const stats = perMode[mode];
      return {
        mode,
        ...Object.fromEntries(K_VALUES.map((k) => [`recall@${k}`, mean(stats?.recall[k] ?? [])])),
        "MRR@10": mean(stats?.rr ?? []),
      };
    });

    console.log(
      `\nRetrieval eval: ${labels.questions.length} labeled questions, ${files.length} documents, ${chunkCount} chunks`,
    );
    console.log(
      `Embedding model: ${embedder.modelId} (${config.embedding.dtype}); chunk size ${config.chunking.maxChars} chars, overlap ${config.chunking.overlapChars}; hybrid = RRF (k=60) over top ${Math.max(config.retrieval.candidates, MAX_K)} of each\n`,
    );
    const header = ["mode", ...K_VALUES.map((k) => `recall@${k}`), "MRR@10"];
    console.log(header.map((h) => h.padEnd(10)).join("  "));
    for (const row of rows) {
      const values = header.map((h) => {
        const value = (row as Record<string, unknown>)[h];
        return typeof value === "number" ? (h === "MRR@10" ? value.toFixed(3) : pct(value)) : String(value);
      });
      console.log(values.map((v) => v.padEnd(10)).join("  "));
    }

    const answerablePass = answerableScores.filter((s) => s >= threshold).length;
    const unanswerableRejected = unanswerableScores.filter((s) => s < threshold).length;
    console.log(`\nRelevance gate (best vector cosine >= ${threshold}):`);
    console.log(`  answerable questions passed:   ${answerablePass}/${answerableScores.length}`);
    console.log(`  unanswerable questions caught: ${unanswerableRejected}/${unanswerableScores.length}`);
    console.log(
      `  lowest answerable score ${Math.min(...answerableScores).toFixed(3)}, highest unanswerable score ${Math.max(...unanswerableScores).toFixed(3)}`,
    );

    const misses = labels.questions.filter((q) => perQuestion[q.id]?.hybrid?.firstRelevantRank === null);
    if (misses.length > 0) {
      console.log(`\nHybrid misses in top ${MAX_K}: ${misses.map((q) => q.id).join(", ")}`);
    }

    if (jsonOut) {
      await writeFile(
        jsonOut,
        `${JSON.stringify(
          {
            questions: labels.questions.length,
            documents: files.length,
            chunks: chunkCount,
            embeddingModel: embedder.modelId,
            modes: rows,
            relevanceGate: {
              threshold,
              answerablePassed: answerablePass,
              answerable: answerableScores.length,
              unanswerableCaught: unanswerableRejected,
              unanswerable: unanswerableScores.length,
              unanswerableScores: Object.fromEntries(labels.unanswerable.map((q, i) => [q.id, unanswerableScores[i]])),
            },
            perQuestion,
          },
          null,
          2,
        )}\n`,
      );
      console.log(`\nWrote ${jsonOut}`);
    }

    await db.dropDatabase();
  } finally {
    await client.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
