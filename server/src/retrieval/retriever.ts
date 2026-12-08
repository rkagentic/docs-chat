import type { Embedder } from "../embeddings/embedder.ts";
import type { ChunkHit, ChunkRepository } from "../store/types.ts";
import { DEFAULT_RRF_K, reciprocalRankFusion } from "./rrf.ts";

export type SearchMode = "vector" | "keyword" | "hybrid";

export interface RetrievedChunk extends Omit<ChunkHit, "score"> {
  /** Score used for ordering in the chosen mode: cosine, BM25, or RRF. */
  score: number;
  vectorScore: number | null;
  keywordScore: number | null;
  vectorRank: number | null;
  keywordRank: number | null;
}

export interface RetrievalResult {
  mode: SearchMode;
  results: RetrievedChunk[];
  /** Highest cosine similarity among vector hits; null when vector search did not run. */
  bestVectorScore: number | null;
}

export interface RetrieverOptions {
  /** Results requested from each underlying search before fusion. */
  candidates: number;
  rrfK?: number;
}

function fromHit(hit: ChunkHit, extra: Partial<RetrievedChunk>): RetrievedChunk {
  return {
    ...hit,
    vectorScore: null,
    keywordScore: null,
    vectorRank: null,
    keywordRank: null,
    ...extra,
  };
}

export class Retriever {
  private readonly chunks: ChunkRepository;
  private readonly embedder: Embedder;
  private readonly options: RetrieverOptions;

  constructor(chunks: ChunkRepository, embedder: Embedder, options: RetrieverOptions) {
    this.chunks = chunks;
    this.embedder = embedder;
    this.options = options;
  }

  async search(query: string, { mode, limit }: { mode: SearchMode; limit: number }): Promise<RetrievalResult> {
    const candidates = Math.max(this.options.candidates, limit);

    const [vectorHits, keywordHits] = await Promise.all([
      mode === "keyword"
        ? null
        : this.embedder.embedQuery(query).then((vector) => this.chunks.vectorSearch(vector, candidates)),
      mode === "vector" ? null : this.chunks.keywordSearch(query, candidates),
    ]);
    const bestVectorScore = vectorHits && vectorHits.length > 0 ? Math.max(...vectorHits.map((h) => h.score)) : null;

    if (mode === "vector") {
      const results = (vectorHits ?? [])
        .slice(0, limit)
        .map((h, i) => fromHit(h, { vectorScore: h.score, vectorRank: i + 1 }));
      return { mode, results, bestVectorScore };
    }
    if (mode === "keyword") {
      const results = (keywordHits ?? [])
        .slice(0, limit)
        .map((h, i) => fromHit(h, { keywordScore: h.score, keywordRank: i + 1 }));
      return { mode, results, bestVectorScore };
    }

    const vectors = vectorHits ?? [];
    const keywords = keywordHits ?? [];
    const fused = reciprocalRankFusion(
      [
        { items: vectors.map((h) => ({ id: h.chunkId, item: h })) },
        { items: keywords.map((h) => ({ id: h.chunkId, item: h })) },
      ],
      this.options.rrfK ?? DEFAULT_RRF_K,
    );
    const vectorById = new Map(vectors.map((h) => [h.chunkId, h.score]));
    const keywordById = new Map(keywords.map((h) => [h.chunkId, h.score]));
    const results = fused.slice(0, limit).map((f) =>
      fromHit(f.item, {
        score: f.score,
        vectorScore: vectorById.get(f.id) ?? null,
        keywordScore: keywordById.get(f.id) ?? null,
        vectorRank: f.ranks[0] ?? null,
        keywordRank: f.ranks[1] ?? null,
      }),
    );
    return { mode, results, bestVectorScore };
  }
}
