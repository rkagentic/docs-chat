import { setTimeout as sleep } from "node:timers/promises";
import { type Collection, type Db, MongoClient, MongoServerError, ObjectId } from "mongodb";
import type { SourceFormat } from "../ingest/chunker.ts";
import type { Logger } from "../logger.ts";
import type {
  ChunkHit,
  ChunkRepository,
  Conversation,
  ConversationRepository,
  ConversationTurn,
  DocumentPatch,
  DocumentRepository,
  DocumentStatus,
  NewChunk,
  NewDocument,
  StoredDocument,
} from "./types.ts";

export const VECTOR_INDEX = "chunks_vector";
export const TEXT_INDEX = "chunks_text";

export function vectorIndexDefinition(dimensions: number) {
  return {
    fields: [
      { type: "vector", path: "embedding", numDimensions: dimensions, similarity: "cosine" },
      { type: "filter", path: "documentId" },
    ],
  };
}

/**
 * Tokens that mix letters and digits, optionally joined by "-", "_" or ".": error codes (E-214),
 * part numbers (CR123A, GC-7), versions (v1). The English analyzer splits "E-214" into "e" and
 * "214", which matches every other error code; this analyzer keeps such identifiers whole.
 */
export const IDENTIFIER_PATTERN =
  "(?=[A-Za-z0-9._-]*[A-Za-z])(?=[A-Za-z0-9._-]*[0-9])[A-Za-z0-9]+(?:[._-][A-Za-z0-9]+)*";

const englishWithIdentifiers = {
  type: "string",
  analyzer: "lucene.english",
  multi: { identifiers: { type: "string", analyzer: "identifiers" } },
};

export const textIndexDefinition = {
  analyzers: [
    {
      name: "identifiers",
      charFilters: [],
      tokenizer: { type: "regexCaptureGroup", pattern: IDENTIFIER_PATTERN, group: 0 },
      tokenFilters: [{ type: "lowercase" }],
    },
  ],
  mappings: {
    dynamic: false,
    fields: {
      text: englishWithIdentifiers,
      heading: englishWithIdentifiers,
      documentId: { type: "objectId" },
    },
  },
};

const KEYWORD_PATHS = [
  "text",
  "heading",
  { value: "text", multi: "identifiers" },
  { value: "heading", multi: "identifiers" },
];

interface DocumentRecord {
  _id: ObjectId;
  filename: string;
  title: string;
  format: SourceFormat;
  sizeBytes: number;
  contentHash: string;
  content: string;
  status: DocumentStatus;
  error: string | null;
  chunkCount: number;
  embeddingModel: string;
  createdAt: Date;
  updatedAt: Date;
}

interface ChunkRecord {
  _id: ObjectId;
  documentId: ObjectId;
  documentTitle: string;
  ordinal: number;
  headingPath: string[];
  /** Heading path joined with " > ", indexed for keyword search. */
  heading: string;
  text: string;
  embedding: number[];
}

interface ConversationRecord {
  _id: ObjectId;
  createdAt: Date;
  updatedAt: Date;
  turns: ConversationTurn[];
}

export interface MongoCollections {
  documents: Collection<DocumentRecord>;
  chunks: Collection<ChunkRecord>;
  conversations: Collection<ConversationRecord>;
}

export async function connectMongo(uri: string): Promise<MongoClient> {
  const client = new MongoClient(uri, { appName: "docs-chat", serverSelectionTimeoutMS: 10_000 });
  await client.connect();
  return client;
}

export function collections(db: Db): MongoCollections {
  return {
    documents: db.collection<DocumentRecord>("documents"),
    chunks: db.collection<ChunkRecord>("chunks"),
    conversations: db.collection<ConversationRecord>("conversations"),
  };
}

/** Parses a hex id; returns null for anything that is not a valid ObjectId. */
export function toObjectId(id: string): ObjectId | null {
  return ObjectId.isValid(id) && /^[a-f0-9]{24}$/i.test(id) ? new ObjectId(id) : null;
}

function toDocument({ _id, content: _content, ...rest }: DocumentRecord): StoredDocument {
  return { id: _id.toHexString(), ...rest };
}

const DOCUMENT_PROJECTION = { content: 0 } as const;

export class MongoDocumentRepository implements DocumentRepository {
  private readonly docs: Collection<DocumentRecord>;

  constructor(docs: Collection<DocumentRecord>) {
    this.docs = docs;
  }

  async create(input: NewDocument): Promise<StoredDocument> {
    const now = new Date();
    const record: DocumentRecord = {
      _id: new ObjectId(),
      ...input,
      status: "pending",
      error: null,
      chunkCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    await this.docs.insertOne(record);
    return toDocument(record);
  }

  async get(id: string): Promise<StoredDocument | null> {
    const _id = toObjectId(id);
    if (!_id) return null;
    const record = await this.docs.findOne({ _id }, { projection: DOCUMENT_PROJECTION });
    return record ? toDocument(record) : null;
  }

  async getContent(id: string): Promise<string | null> {
    const _id = toObjectId(id);
    if (!_id) return null;
    const record = await this.docs.findOne({ _id }, { projection: { content: 1 } });
    return record?.content ?? null;
  }

  async findByHash(contentHash: string): Promise<StoredDocument | null> {
    const record = await this.docs.findOne({ contentHash }, { projection: DOCUMENT_PROJECTION });
    return record ? toDocument(record) : null;
  }

  async list(): Promise<StoredDocument[]> {
    const records = await this.docs.find({}, { projection: DOCUMENT_PROJECTION }).sort({ createdAt: -1 }).toArray();
    return records.map(toDocument);
  }

  async listByStatus(statuses: DocumentStatus[]): Promise<StoredDocument[]> {
    const records = await this.docs
      .find({ status: { $in: statuses } }, { projection: DOCUMENT_PROJECTION })
      .sort({ createdAt: 1 })
      .toArray();
    return records.map(toDocument);
  }

  async update(id: string, patch: DocumentPatch): Promise<void> {
    const _id = toObjectId(id);
    if (!_id) return;
    await this.docs.updateOne({ _id }, { $set: { ...patch, updatedAt: new Date() } });
  }

  async delete(id: string): Promise<boolean> {
    const _id = toObjectId(id);
    if (!_id) return false;
    const result = await this.docs.deleteOne({ _id });
    return result.deletedCount === 1;
  }
}

function toHit(record: Omit<ChunkRecord, "embedding"> & { score: number }): ChunkHit {
  return {
    chunkId: record._id.toHexString(),
    documentId: record.documentId.toHexString(),
    documentTitle: record.documentTitle,
    ordinal: record.ordinal,
    headingPath: record.headingPath,
    text: record.text,
    score: record.score,
  };
}

export class MongoChunkRepository implements ChunkRepository {
  private readonly chunks: Collection<ChunkRecord>;

  constructor(chunks: Collection<ChunkRecord>) {
    this.chunks = chunks;
  }

  async insertMany(chunks: NewChunk[]): Promise<void> {
    if (chunks.length === 0) return;
    await this.chunks.insertMany(
      chunks.map((c) => ({
        _id: new ObjectId(),
        documentId: new ObjectId(c.documentId),
        documentTitle: c.documentTitle,
        ordinal: c.ordinal,
        headingPath: c.headingPath,
        heading: c.headingPath.join(" > "),
        text: c.text,
        embedding: c.embedding,
      })),
    );
  }

  async deleteByDocument(documentId: string): Promise<number> {
    const _id = toObjectId(documentId);
    if (!_id) return 0;
    const result = await this.chunks.deleteMany({ documentId: _id });
    return result.deletedCount;
  }

  async vectorSearch(vector: number[], limit: number, documentId?: ObjectId): Promise<ChunkHit[]> {
    const records = await this.chunks
      .aggregate<Omit<ChunkRecord, "embedding"> & { score: number }>([
        {
          $vectorSearch: {
            index: VECTOR_INDEX,
            path: "embedding",
            queryVector: vector,
            // ANN candidate pool; a larger multiple of `limit` trades latency for recall.
            numCandidates: Math.min(10_000, Math.max(limit * 20, 100)),
            limit,
            ...(documentId ? { filter: { documentId } } : {}),
          },
        },
        { $project: { embedding: 0, score: { $meta: "vectorSearchScore" } } },
      ])
      .toArray();
    // For cosine similarity Atlas reports score = (1 + cosine) / 2; convert back to cosine.
    return records.map((r) => toHit({ ...r, score: 2 * r.score - 1 }));
  }

  async keywordSearch(query: string, limit: number): Promise<ChunkHit[]> {
    if (!query.trim()) return [];
    const records = await this.chunks
      .aggregate<Omit<ChunkRecord, "embedding"> & { score: number }>([
        { $search: { index: TEXT_INDEX, text: { query, path: KEYWORD_PATHS } } },
        { $limit: limit },
        { $project: { embedding: 0, score: { $meta: "searchScore" } } },
      ])
      .toArray();
    return records.map(toHit);
  }

  async awaitSearchable(documentId: string, probe: number[], timeoutMs: number): Promise<boolean> {
    const _id = toObjectId(documentId);
    if (!_id) return false;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const [vectorHits, textHits] = await Promise.all([
        this.vectorSearch(probe, 1, _id),
        this.chunks
          .aggregate([
            { $search: { index: TEXT_INDEX, equals: { path: "documentId", value: _id } } },
            { $limit: 1 },
            { $project: { _id: 1 } },
          ])
          .toArray(),
      ]);
      if (vectorHits.length > 0 && textHits.length > 0) return true;
      await sleep(250);
    }
    return false;
  }
}

export class MongoConversationRepository implements ConversationRepository {
  private readonly conversations: Collection<ConversationRecord>;

  constructor(conversations: Collection<ConversationRecord>) {
    this.conversations = conversations;
  }

  async create(): Promise<Conversation> {
    const now = new Date();
    const record: ConversationRecord = { _id: new ObjectId(), createdAt: now, updatedAt: now, turns: [] };
    await this.conversations.insertOne(record);
    return { id: record._id.toHexString(), createdAt: now, updatedAt: now, turns: [] };
  }

  async get(id: string): Promise<Conversation | null> {
    const _id = toObjectId(id);
    if (!_id) return null;
    const record = await this.conversations.findOne({ _id });
    if (!record) return null;
    const { _id: recordId, ...rest } = record;
    return { id: recordId.toHexString(), ...rest };
  }

  async appendTurns(id: string, turns: ConversationTurn[]): Promise<void> {
    const _id = toObjectId(id);
    if (!_id) return;
    await this.conversations.updateOne(
      { _id },
      { $push: { turns: { $each: turns } }, $set: { updatedAt: new Date() } },
    );
  }
}

interface SearchIndexInfo {
  name: string;
  queryable?: boolean;
  status?: string;
  latestDefinition?: { fields?: { type?: string; numDimensions?: number }[] };
}

/**
 * Creates the collections, regular indexes and the two search indexes if they are missing, then
 * waits until both search indexes report `queryable`. Refuses to start if the existing vector
 * index was built for a different embedding size.
 */
export async function ensureIndexes(db: Db, dimensions: number, logger: Logger, timeoutMs: number): Promise<void> {
  const { documents, chunks, conversations } = collections(db);
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  for (const name of [documents.collectionName, chunks.collectionName, conversations.collectionName]) {
    if (!existing.has(name)) {
      try {
        await db.createCollection(name);
      } catch (error) {
        // Another process may have created it between the listing and now.
        if (!(error instanceof MongoServerError && error.codeName === "NamespaceExists")) throw error;
      }
    }
  }
  await documents.createIndex({ contentHash: 1 }, { unique: true });
  await documents.createIndex({ createdAt: -1 });
  await chunks.createIndex({ documentId: 1, ordinal: 1 });

  const indexes = (await chunks.listSearchIndexes().toArray()) as SearchIndexInfo[];
  const vector = indexes.find((i) => i.name === VECTOR_INDEX);
  if (!vector) {
    logger.info({ index: VECTOR_INDEX, dimensions }, "creating vector search index");
    await chunks.createSearchIndex({
      name: VECTOR_INDEX,
      type: "vectorSearch",
      definition: vectorIndexDefinition(dimensions),
    });
  } else {
    const indexed = vector.latestDefinition?.fields?.find((f) => f.type === "vector")?.numDimensions;
    if (indexed !== undefined && indexed !== dimensions) {
      throw new Error(
        `Vector index ${VECTOR_INDEX} has ${indexed} dimensions but the embedding model produces ${dimensions}. ` +
          "Drop the chunks collection (or use another MONGODB_DB) and re-ingest after changing EMBEDDING_MODEL.",
      );
    }
  }
  if (!indexes.some((i) => i.name === TEXT_INDEX)) {
    logger.info({ index: TEXT_INDEX }, "creating full-text search index");
    await chunks.createSearchIndex({ name: TEXT_INDEX, type: "search", definition: textIndexDefinition });
  }

  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const current = (await chunks.listSearchIndexes().toArray()) as SearchIndexInfo[];
    const pending = [VECTOR_INDEX, TEXT_INDEX].filter((name) => !current.find((i) => i.name === name)?.queryable);
    if (pending.length === 0) break;
    if (Date.now() > deadline) {
      throw new Error(`Search indexes not queryable after ${timeoutMs} ms: ${pending.join(", ")}`);
    }
    logger.debug({ pending }, "waiting for search indexes");
    await sleep(1_000);
  }
  logger.info({ indexes: [VECTOR_INDEX, TEXT_INDEX] }, "search indexes are queryable");
}
