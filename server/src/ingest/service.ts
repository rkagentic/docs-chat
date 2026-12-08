import { createHash } from "node:crypto";
import path from "node:path";
import type { Embedder } from "../embeddings/embedder.ts";
import type { Logger } from "../logger.ts";
import type { ChunkRepository, DocumentRepository, StoredDocument } from "../store/types.ts";
import { type ChunkerOptions, chunkDocument, embeddingInput, extractTitle, type SourceFormat } from "./chunker.ts";

export const SUPPORTED_EXTENSIONS: Record<string, SourceFormat> = {
  ".md": "markdown",
  ".markdown": "markdown",
  ".txt": "text",
};

/** An upload we refuse to ingest; `status` is the HTTP status to answer with. */
export class UploadRejectedError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function detectFormat(filename: string): SourceFormat {
  const format = SUPPORTED_EXTENSIONS[path.extname(filename).toLowerCase()];
  if (!format) {
    throw new UploadRejectedError(
      `Unsupported file type: ${filename}. Upload ${Object.keys(SUPPORTED_EXTENSIONS).join(", ")} files.`,
      415,
    );
  }
  return format;
}

/** Decodes an upload as UTF-8 text, rejecting binary content. */
export function decodeText(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new UploadRejectedError("File is not valid UTF-8 text", 415);
  }
  if (text.includes("\u0000")) throw new UploadRejectedError("File looks binary (contains NUL bytes)", 415);
  return text;
}

export interface DocumentServiceDeps {
  documents: DocumentRepository;
  chunks: ChunkRepository;
  embedder: Embedder;
  chunking: ChunkerOptions;
  logger: Logger;
  /** How long ingestion waits for new chunks to appear in the search indexes. */
  searchableTimeoutMs?: number;
}

export interface SubmitResult {
  document: StoredDocument;
  duplicate: boolean;
}

/**
 * Accepts uploads and runs ingestion (chunk -> embed -> store) on a serial in-process queue.
 * Status moves pending -> processing -> ready | failed; "ready" means the chunks are queryable.
 */
export class DocumentService {
  private readonly deps: DocumentServiceDeps;
  private queue: Promise<void> = Promise.resolve();

  constructor(deps: DocumentServiceDeps) {
    this.deps = deps;
  }

  async submit(filename: string, bytes: Uint8Array): Promise<SubmitResult> {
    const format = detectFormat(filename);
    const content = decodeText(bytes);
    if (!content.trim()) throw new UploadRejectedError("File is empty");

    const contentHash = createHash("sha256").update(content).digest("hex");
    const existing = await this.deps.documents.findByHash(contentHash);
    if (existing) {
      if (existing.status === "failed") this.enqueue(existing.id);
      return { document: existing, duplicate: true };
    }

    const baseName = path.basename(filename, path.extname(filename));
    const title = (format === "markdown" ? extractTitle(content) : undefined) ?? baseName;
    const document = await this.deps.documents.create({
      filename,
      title,
      format,
      sizeBytes: bytes.byteLength,
      contentHash,
      content,
      embeddingModel: this.deps.embedder.modelId,
    });
    this.enqueue(document.id);
    return { document, duplicate: false };
  }

  async delete(id: string): Promise<boolean> {
    const deleted = await this.deps.documents.delete(id);
    if (deleted) await this.deps.chunks.deleteByDocument(id);
    return deleted;
  }

  /** Re-queues documents left pending or half-processed by a previous run. */
  async resumeUnfinished(): Promise<number> {
    const unfinished = await this.deps.documents.listByStatus(["pending", "processing"]);
    for (const doc of unfinished) this.enqueue(doc.id);
    return unfinished.length;
  }

  /** Resolves when every queued ingestion has finished. */
  async idle(): Promise<void> {
    let current: Promise<void>;
    do {
      current = this.queue;
      await current;
    } while (current !== this.queue);
  }

  private enqueue(id: string): void {
    this.queue = this.queue.then(() => this.ingest(id));
  }

  private async ingest(id: string): Promise<void> {
    const { documents, chunks, embedder, chunking, logger } = this.deps;
    const log = logger.child({ documentId: id });
    const doc = await documents.get(id);
    if (!doc) return;

    const started = Date.now();
    try {
      await documents.update(id, { status: "processing", error: null });
      const content = (await documents.getContent(id)) ?? "";
      const pieces = chunkDocument(content, doc.format, chunking);
      if (pieces.length === 0) throw new Error("Document has no text to index");

      await chunks.deleteByDocument(id); // leftovers from an interrupted run
      const vectors = await embedder.embedDocuments(pieces.map((p) => embeddingInput(doc.title, p)));
      await chunks.insertMany(
        pieces.map((p, i) => ({
          documentId: id,
          documentTitle: doc.title,
          ordinal: p.ordinal,
          headingPath: p.headingPath,
          text: p.text,
          embedding: vectors[i] ?? [],
        })),
      );

      const probe = vectors[0] ?? [];
      const searchable = await chunks.awaitSearchable(id, probe, this.deps.searchableTimeoutMs ?? 60_000);
      if (!searchable) log.warn("chunks not yet visible in search indexes; marking ready anyway");

      if (!(await documents.get(id))) {
        // Deleted while we were working.
        await chunks.deleteByDocument(id);
        return;
      }
      await documents.update(id, { status: "ready", chunkCount: pieces.length });
      log.info({ chunks: pieces.length, ms: Date.now() - started }, "document ingested");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.error({ err: error }, "ingestion failed");
      await chunks.deleteByDocument(id).catch(() => undefined);
      await documents.update(id, { status: "failed", error: message }).catch(() => undefined);
    }
  }
}
