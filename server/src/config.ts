import { z } from "zod";

const intFromEnv = (fallback: number) => z.coerce.number().int().positive().default(fallback);

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: intFromEnv(4100),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  MONGODB_URI: z.string().min(1).default("mongodb://localhost:27118/?directConnection=true"),
  MONGODB_DB: z.string().min(1).default("docs_chat"),
  SEARCH_INDEX_TIMEOUT_MS: intFromEnv(180_000),

  EMBEDDING_MODEL: z.string().min(1).default("Xenova/all-MiniLM-L6-v2"),
  EMBEDDING_DTYPE: z.enum(["fp32", "fp16", "q8", "q4"]).default("fp32"),
  MODEL_CACHE_DIR: z.string().min(1).optional(),

  LLM_PROVIDER: z.enum(["anthropic", "fake"]).default("anthropic"),
  CLAUDE_MODEL: z.string().min(1).default("claude-opus-5-5"),
  CLAUDE_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
  CLAUDE_MAX_TOKENS: intFromEnv(64_000),
  CLAUDE_FALLBACKS: z.enum(["default", "off"]).default("default"),

  CHUNK_MAX_CHARS: intFromEnv(900),
  CHUNK_OVERLAP_CHARS: z.coerce.number().int().min(0).default(150),
  RETRIEVAL_TOP_K: intFromEnv(6),
  RETRIEVAL_CANDIDATES: intFromEnv(20),
  MIN_RELEVANCE: z.coerce.number().min(-1).max(1).default(0.3),
  HISTORY_TURNS: z.coerce.number().int().min(0).default(6),
  MAX_UPLOAD_BYTES: intFromEnv(2_000_000),
});

export type Env = z.infer<typeof envSchema>;

export interface AppConfig {
  env: Env["NODE_ENV"];
  port: number;
  logLevel: Env["LOG_LEVEL"];
  mongo: { uri: string; dbName: string; searchIndexTimeoutMs: number };
  embedding: { model: string; dtype: Env["EMBEDDING_DTYPE"]; cacheDir: string | undefined };
  llm: {
    provider: Env["LLM_PROVIDER"];
    model: string;
    effort: Env["CLAUDE_EFFORT"];
    maxTokens: number;
    fallbacks: Env["CLAUDE_FALLBACKS"];
  };
  chunking: { maxChars: number; overlapChars: number };
  retrieval: RetrievalSettings;
  historyTurns: number;
  maxUploadBytes: number;
}

export interface RetrievalSettings {
  /** Number of fused chunks handed to the answer model. */
  topK: number;
  /** Number of results requested from each of vector and keyword search before fusion. */
  candidates: number;
  /** Minimum cosine similarity (-1..1) of the best vector hit before we try to answer at all. */
  minRelevance: number;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${issues}`);
  }
  const e = parsed.data;
  if (e.CHUNK_OVERLAP_CHARS >= e.CHUNK_MAX_CHARS) {
    throw new Error("Invalid configuration: CHUNK_OVERLAP_CHARS must be smaller than CHUNK_MAX_CHARS");
  }
  return {
    env: e.NODE_ENV,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    mongo: { uri: e.MONGODB_URI, dbName: e.MONGODB_DB, searchIndexTimeoutMs: e.SEARCH_INDEX_TIMEOUT_MS },
    embedding: { model: e.EMBEDDING_MODEL, dtype: e.EMBEDDING_DTYPE, cacheDir: e.MODEL_CACHE_DIR },
    llm: {
      provider: e.LLM_PROVIDER,
      model: e.CLAUDE_MODEL,
      effort: e.CLAUDE_EFFORT,
      maxTokens: e.CLAUDE_MAX_TOKENS,
      fallbacks: e.CLAUDE_FALLBACKS,
    },
    chunking: { maxChars: e.CHUNK_MAX_CHARS, overlapChars: e.CHUNK_OVERLAP_CHARS },
    retrieval: { topK: e.RETRIEVAL_TOP_K, candidates: e.RETRIEVAL_CANDIDATES, minRelevance: e.MIN_RELEVANCE },
    historyTurns: e.HISTORY_TURNS,
    maxUploadBytes: e.MAX_UPLOAD_BYTES,
  };
}
