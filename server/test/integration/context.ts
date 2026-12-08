import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Db, MongoClient } from "mongodb";
import { pino } from "pino";
import { loadConfig } from "../../src/config.ts";
import { TransformersEmbedder } from "../../src/embeddings/transformers.ts";
import type { Logger } from "../../src/logger.ts";
import {
  collections,
  connectMongo,
  ensureIndexes,
  MongoChunkRepository,
  MongoConversationRepository,
  MongoDocumentRepository,
} from "../../src/store/mongo.ts";

const corpusDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../eval/corpus");

export const readCorpusFile = (name: string) => readFile(path.join(corpusDir, name));

export interface IntegrationContext {
  client: MongoClient;
  db: Db;
  embedder: TransformersEmbedder;
  documents: MongoDocumentRepository;
  chunks: MongoChunkRepository;
  conversations: MongoConversationRepository;
  logger: Logger;
  config: ReturnType<typeof loadConfig>;
  close(): Promise<void>;
}

/** Connects to the local Atlas deployment and prepares a throwaway database with search indexes. */
export async function createIntegrationContext(): Promise<IntegrationContext> {
  const config = loadConfig();
  const logger: Logger = pino({ level: process.env.TEST_LOG_LEVEL ?? "silent" });
  const embedder = new TransformersEmbedder(config.embedding);
  await embedder.init();

  const client = await connectMongo(config.mongo.uri);
  const db = client.db(`docs_chat_test_${randomBytes(4).toString("hex")}`);
  await ensureIndexes(db, embedder.dimensions, logger, config.mongo.searchIndexTimeoutMs);
  const c = collections(db);
  return {
    client,
    db,
    embedder,
    documents: new MongoDocumentRepository(c.documents),
    chunks: new MongoChunkRepository(c.chunks),
    conversations: new MongoConversationRepository(c.conversations),
    logger,
    config,
    async close() {
      await db.dropDatabase();
      await client.close();
    },
  };
}
