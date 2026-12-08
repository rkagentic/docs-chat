import { randomBytes } from "node:crypto";
import { cosineSimilarity } from "../../src/embeddings/embedder.ts";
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
} from "../../src/store/types.ts";

const newId = () => randomBytes(12).toString("hex");

/** In-memory repositories for API tests; the MongoDB versions are covered by integration tests. */
export class MemoryDocumentRepository implements DocumentRepository {
  readonly records = new Map<string, StoredDocument & { content: string }>();

  async create(input: NewDocument): Promise<StoredDocument> {
    const now = new Date();
    const record = {
      id: newId(),
      ...input,
      status: "pending" as const,
      error: null,
      chunkCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.records.set(record.id, record);
    return this.strip(record);
  }

  async get(id: string) {
    const record = this.records.get(id);
    return record ? this.strip(record) : null;
  }

  async getContent(id: string) {
    return this.records.get(id)?.content ?? null;
  }

  async findByHash(contentHash: string) {
    const record = [...this.records.values()].find((r) => r.contentHash === contentHash);
    return record ? this.strip(record) : null;
  }

  async list() {
    return [...this.records.values()].reverse().map((r) => this.strip(r));
  }

  async listByStatus(statuses: DocumentStatus[]) {
    return [...this.records.values()].filter((r) => statuses.includes(r.status)).map((r) => this.strip(r));
  }

  async update(id: string, patch: DocumentPatch) {
    const record = this.records.get(id);
    if (record) this.records.set(id, { ...record, ...patch, updatedAt: new Date() });
  }

  async delete(id: string) {
    return this.records.delete(id);
  }

  private strip({ content: _content, ...rest }: StoredDocument & { content: string }): StoredDocument {
    return { ...rest };
  }
}

export class MemoryChunkRepository implements ChunkRepository {
  readonly chunks: (NewChunk & { id: string })[] = [];

  async insertMany(chunks: NewChunk[]) {
    for (const c of chunks) this.chunks.push({ ...c, id: newId() });
  }

  async deleteByDocument(documentId: string) {
    const before = this.chunks.length;
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      if (this.chunks[i]?.documentId === documentId) this.chunks.splice(i, 1);
    }
    return before - this.chunks.length;
  }

  async vectorSearch(vector: number[], limit: number): Promise<ChunkHit[]> {
    return this.chunks
      .map((c) => this.hit(c, cosineSimilarity(vector, c.embedding)))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  async keywordSearch(query: string, limit: number): Promise<ChunkHit[]> {
    const terms = new Set(query.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
    return this.chunks
      .map((c) => {
        const words = new Set(`${c.text} ${c.headingPath.join(" ")}`.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
        return this.hit(c, [...terms].filter((t) => words.has(t)).length);
      })
      .filter((h) => h.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  async awaitSearchable() {
    return true;
  }

  private hit(c: NewChunk & { id: string }, score: number): ChunkHit {
    return {
      chunkId: c.id,
      documentId: c.documentId,
      documentTitle: c.documentTitle,
      ordinal: c.ordinal,
      headingPath: c.headingPath,
      text: c.text,
      score,
    };
  }
}

export class MemoryConversationRepository implements ConversationRepository {
  readonly records = new Map<string, Conversation>();

  async create(): Promise<Conversation> {
    const now = new Date();
    const conversation = { id: newId(), createdAt: now, updatedAt: now, turns: [] };
    this.records.set(conversation.id, conversation);
    return { ...conversation, turns: [] };
  }

  async get(id: string) {
    const record = this.records.get(id);
    return record ? { ...record, turns: [...record.turns] } : null;
  }

  async appendTurns(id: string, turns: ConversationTurn[]) {
    const record = this.records.get(id);
    if (record) record.turns.push(...turns);
  }
}
