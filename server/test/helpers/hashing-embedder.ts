import { createHash } from "node:crypto";
import type { Embedder } from "../../src/embeddings/embedder.ts";

/**
 * Deterministic bag-of-words embedder for tests: each lower-cased word is hashed into one of
 * `dimensions` buckets and the vector is L2-normalised. Texts that share words get a positive
 * cosine similarity; texts that share none get 0.
 */
export class HashingEmbedder implements Embedder {
  readonly modelId = "test-hashing";
  readonly dimensions: number;
  calls = 0;

  constructor(dimensions = 64) {
    this.dimensions = dimensions;
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    this.calls += 1;
    return texts.map((t) => this.vector(t));
  }

  async embedQuery(text: string): Promise<number[]> {
    this.calls += 1;
    return this.vector(text);
  }

  private vector(text: string): number[] {
    const v = new Array<number>(this.dimensions).fill(0);
    for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
      const bucket = createHash("sha1").update(word).digest().readUInt32BE(0) % this.dimensions;
      v[bucket] = (v[bucket] ?? 0) + 1;
    }
    const norm = Math.hypot(...v);
    return norm === 0 ? v : v.map((x) => x / norm);
  }
}
