/**
 * Downloads and caches the embedding model ahead of time (used by the Docker build so the
 * container does not fetch it on first request).
 */
import { loadConfig } from "../config.ts";
import { TransformersEmbedder } from "./transformers.ts";

const config = loadConfig();
const embedder = new TransformersEmbedder(config.embedding);
await embedder.init();
console.log(`Cached ${embedder.modelId} (${config.embedding.dtype}, ${embedder.dimensions} dimensions)`);
