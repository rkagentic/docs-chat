import type { SourceFormat } from "../ingest/chunker.ts";

export type DocumentStatus = "pending" | "processing" | "ready" | "failed";

export interface StoredDocument {
  id: string;
  filename: string;
  title: string;
  format: SourceFormat;
  sizeBytes: number;
  contentHash: string;
  status: DocumentStatus;
  error: string | null;
  chunkCount: number;
  embeddingModel: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface NewDocument {
  filename: string;
  title: string;
  format: SourceFormat;
  sizeBytes: number;
  contentHash: string;
  content: string;
  embeddingModel: string;
}

export type DocumentPatch = Partial<Pick<StoredDocument, "status" | "error" | "chunkCount">>;

export interface DocumentRepository {
  create(input: NewDocument): Promise<StoredDocument>;
  get(id: string): Promise<StoredDocument | null>;
  getContent(id: string): Promise<string | null>;
  findByHash(contentHash: string): Promise<StoredDocument | null>;
  list(): Promise<StoredDocument[]>;
  listByStatus(statuses: DocumentStatus[]): Promise<StoredDocument[]>;
  update(id: string, patch: DocumentPatch): Promise<void>;
  delete(id: string): Promise<boolean>;
}

export interface NewChunk {
  documentId: string;
  documentTitle: string;
  ordinal: number;
  headingPath: string[];
  text: string;
  embedding: number[];
}

export interface ChunkHit {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  ordinal: number;
  headingPath: string[];
  text: string;
  /** Vector search: cosine similarity (-1..1). Keyword search: BM25 relevance score. */
  score: number;
}

export interface ChunkRepository {
  insertMany(chunks: NewChunk[]): Promise<void>;
  deleteByDocument(documentId: string): Promise<number>;
  vectorSearch(vector: number[], limit: number): Promise<ChunkHit[]>;
  keywordSearch(query: string, limit: number): Promise<ChunkHit[]>;
  /**
   * Resolves once a document's chunks show up in both search indexes (they are eventually
   * consistent with the collection). Returns false if that did not happen within the timeout.
   */
  awaitSearchable(documentId: string, probe: number[], timeoutMs: number): Promise<boolean>;
}

export interface SourceRef {
  /** 1-based number the answer uses to cite this source, e.g. [2]. */
  n: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  headingPath: string[];
  text: string;
}

export interface ConversationTurn {
  role: "user" | "assistant";
  content: string;
  createdAt: Date;
  /** Assistant turns only: sources the answer cited. */
  citations?: SourceRef[];
  /** Assistant turns only: false when the answer was not backed by any retrieved source. */
  grounded?: boolean;
}

export interface Conversation {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  turns: ConversationTurn[];
}

export interface ConversationRepository {
  create(): Promise<Conversation>;
  get(id: string): Promise<Conversation | null>;
  appendTurns(id: string, turns: ConversationTurn[]): Promise<void>;
}
