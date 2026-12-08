import { env, type FeatureExtractionPipeline, pipeline } from "@huggingface/transformers";
import type { Embedder } from "./embedder.ts";

export interface TransformersEmbedderOptions {
  model: string;
  dtype: "fp32" | "fp16" | "q8" | "q4";
  cacheDir?: string | undefined;
  batchSize?: number;
}

/**
 * Sentence embeddings computed in-process with transformers.js (ONNX Runtime). The model is
 * downloaded from the Hugging Face Hub on first use and cached on disk; no API key is needed.
 * Vectors are mean-pooled and L2-normalised, so cosine similarity equals the dot product.
 */
export class TransformersEmbedder implements Embedder {
  readonly modelId: string;
  private readonly options: TransformersEmbedderOptions;
  private extractor: Promise<FeatureExtractionPipeline> | undefined;
  private dims: number | undefined;

  constructor(options: TransformersEmbedderOptions) {
    this.options = options;
    this.modelId = options.model;
  }

  get dimensions(): number {
    if (this.dims === undefined) throw new Error("Embedder not initialised: call init() first");
    return this.dims;
  }

  /** Loads the model and probes its output size. Safe to call more than once. */
  async init(): Promise<void> {
    if (this.dims !== undefined) return;
    const [probe] = await this.embed(["dimension probe"]);
    this.dims = probe?.length ?? 0;
    if (!this.dims) throw new Error(`Model ${this.modelId} returned an empty embedding`);
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    return this.embed(texts);
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.embed([text]);
    if (!vector) throw new Error("No embedding returned for query");
    return vector;
  }

  private load(): Promise<FeatureExtractionPipeline> {
    // transformers.js 4.3 resolves at least one file (config.json) through the global cache
    // directory even when `cache_dir` is passed, so set both; otherwise a pre-baked cache (Docker
    // image) is incomplete and that file is fetched from the Hub on every start.
    if (this.options.cacheDir) env.cacheDir = this.options.cacheDir;
    this.extractor ??= pipeline("feature-extraction", this.options.model, {
      dtype: this.options.dtype,
      ...(this.options.cacheDir ? { cache_dir: this.options.cacheDir } : {}),
    }).catch((error: unknown) => {
      this.extractor = undefined;
      throw error;
    });
    return this.extractor;
  }

  private async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const extractor = await this.load();
    const batchSize = this.options.batchSize ?? 16;
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const output = await extractor(batch, { pooling: "mean", normalize: true });
      vectors.push(...(output.tolist() as number[][]));
    }
    return vectors;
  }
}
