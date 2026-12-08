import { readSse } from "./sse.ts";

export type DocumentStatus = "pending" | "processing" | "ready" | "failed";

export interface DocumentSummary {
  id: string;
  filename: string;
  title: string;
  format: "markdown" | "text";
  sizeBytes: number;
  status: DocumentStatus;
  error: string | null;
  chunkCount: number;
  embeddingModel: string;
  createdAt: string;
  updatedAt: string;
}

export interface SourceRef {
  n: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  headingPath: string[];
  text: string;
}

export type ChatEvent =
  | { type: "meta"; conversationId: string; provider: string; model: string }
  | { type: "sources"; sources: SourceRef[] }
  | { type: "delta"; text: string }
  | { type: "done"; answer: string; citations: SourceRef[]; grounded: boolean; stopReason: string | null }
  | { type: "error"; message: string };

export interface Health {
  status: string;
  llm: { provider: string; model: string };
  embeddingModel: string;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function errorFrom(response: Response): Promise<ApiError> {
  let message = `Request failed (${response.status})`;
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string") message = body.error;
  } catch {
    // Not JSON (e.g. a proxy error page); keep the generic message.
  }
  return new ApiError(response.status, message);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  if (!response.ok) throw await errorFrom(response);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export const api = {
  health: () => request<Health>("/api/health"),

  listDocuments: async () => (await request<{ documents: DocumentSummary[] }>("/api/documents")).documents,

  uploadDocument: async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<{ document: DocumentSummary; duplicate: boolean }>("/api/documents", {
      method: "POST",
      body: form,
    });
  },

  deleteDocument: (id: string) => request<void>(`/api/documents/${encodeURIComponent(id)}`, { method: "DELETE" }),
};

const CHAT_EVENT_TYPES = new Set(["meta", "sources", "delta", "done", "error"]);

/** Sends a chat message and yields the server's SSE events as they arrive. */
export async function* streamChat(
  input: { message: string; conversationId?: string | undefined },
  signal?: AbortSignal,
): AsyncGenerator<ChatEvent> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify(input),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw await errorFrom(response);
  if (!response.body) throw new ApiError(response.status, "The server sent an empty response.");
  for await (const message of readSse(response.body, signal)) {
    if (!CHAT_EVENT_TYPES.has(message.event)) continue;
    yield { type: message.event, ...(JSON.parse(message.data) as object) } as ChatEvent;
  }
}
