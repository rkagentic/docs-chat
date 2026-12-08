/**
 * Anything that turns text into fixed-size vectors. The local transformers.js model implements
 * this; a hosted embedding API could too, as long as `dimensions` matches the vector index.
 */
export interface Embedder {
  /** Identifier stored with each document so a model change can be detected. */
  readonly modelId: string;
  readonly dimensions: number;
  /** Embeddings for passages that will be stored and searched. */
  embedDocuments(texts: string[]): Promise<number[][]>;
  /** Embedding for a search query. Some models embed queries differently from passages. */
  embedQuery(text: string): Promise<number[]>;
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) throw new Error(`Vector length mismatch: ${a.length} vs ${b.length}`);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
