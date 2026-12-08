import type Anthropic from "@anthropic-ai/sdk";

export interface AnswerRequest {
  system: string;
  messages: Anthropic.MessageParam[];
}

export type AnswerEvent =
  | { type: "text"; text: string }
  /** The provider switched models mid-answer (server-side refusal fallback). */
  | { type: "fallback"; from: string; to: string }
  | { type: "done"; stopReason: string | null; model: string };

/** A language model that streams an answer for a prepared prompt. */
export interface AnswerModel {
  /** "anthropic" in production; "fake" only when LLM_PROVIDER=fake is set explicitly. */
  readonly provider: string;
  readonly model: string;
  stream(request: AnswerRequest, signal?: AbortSignal): AsyncIterable<AnswerEvent>;
}

/** An answer-model failure whose message is safe to show to the user. */
export class AnswerModelError extends Error {
  readonly status: number | undefined;

  constructor(message: string, options?: { status?: number | undefined; cause?: unknown }) {
    super(message, { cause: options?.cause });
    this.status = options?.status;
  }
}
