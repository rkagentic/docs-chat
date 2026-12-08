import Anthropic from "@anthropic-ai/sdk";
import type { Logger } from "../logger.ts";
import { type AnswerEvent, type AnswerModel, AnswerModelError, type AnswerRequest } from "./model.ts";

export interface AnthropicAnswerModelOptions {
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  maxTokens: number;
  /** "default" opts into server-side refusal fallbacks; "off" sends a plain request. */
  fallbacks: "default" | "off";
}

const SERVER_SIDE_FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Maps SDK errors to messages that are safe to show in the chat UI. */
export function toAnswerModelError(error: unknown): AnswerModelError {
  if (error instanceof AnswerModelError) return error;
  if (error instanceof Anthropic.AuthenticationError) {
    return new AnswerModelError("Claude rejected the API credentials. Check ANTHROPIC_API_KEY.", {
      status: 401,
      cause: error,
    });
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    return new AnswerModelError("The API key is not allowed to use the configured Claude model.", {
      status: 403,
      cause: error,
    });
  }
  if (error instanceof Anthropic.NotFoundError) {
    return new AnswerModelError("The configured Claude model was not found. Check CLAUDE_MODEL.", {
      status: 404,
      cause: error,
    });
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new AnswerModelError("Claude is rate limiting requests. Try again shortly.", { status: 429, cause: error });
  }
  if (error instanceof Anthropic.BadRequestError) {
    return new AnswerModelError("Claude rejected the request.", { status: 400, cause: error });
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new AnswerModelError("Could not reach the Claude API.", { cause: error });
  }
  if (error instanceof Anthropic.APIError) {
    return new AnswerModelError("The Claude API returned an error.", { status: error.status, cause: error });
  }
  return new AnswerModelError("The answer model failed; see the server logs.", { cause: error });
}

/** Streams answers from Claude through the official Anthropic SDK. */
export class AnthropicAnswerModel implements AnswerModel {
  readonly provider = "anthropic";
  readonly model: string;
  private readonly client: Anthropic;
  private readonly options: AnthropicAnswerModelOptions;
  private readonly logger: Logger;

  constructor(client: Anthropic, options: AnthropicAnswerModelOptions, logger: Logger) {
    this.client = client;
    this.options = options;
    this.model = options.model;
    this.logger = logger;
  }

  async *stream(request: AnswerRequest, signal?: AbortSignal): AsyncIterable<AnswerEvent> {
    const { model, effort, maxTokens, fallbacks } = this.options;
    try {
      // Thinking is left at the model default (adaptive on current Claude models); effort sets depth.
      const stream = this.client.beta.messages.stream(
        {
          model,
          max_tokens: maxTokens,
          system: request.system,
          messages: request.messages,
          output_config: { effort },
          ...(fallbacks === "default" ? { betas: [SERVER_SIDE_FALLBACK_BETA], fallbacks: "default" as const } : {}),
        },
        signal ? { signal } : undefined,
      );

      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          yield { type: "text", text: event.delta.text };
        } else if (event.type === "content_block_start" && event.content_block.type === "fallback") {
          const { from, to } = event.content_block;
          this.logger.warn({ from: from.model, to: to.model }, "Claude declined; server-side fallback continued");
          yield { type: "fallback", from: from.model, to: to.model };
        }
      }

      const final = await stream.finalMessage();
      if (final.stop_reason === "refusal") {
        this.logger.warn({ category: final.stop_details?.category ?? null }, "Claude declined to answer");
      }
      this.logger.info({ model: final.model, stopReason: final.stop_reason, usage: final.usage }, "answer generated");
      yield { type: "done", stopReason: final.stop_reason, model: final.model };
    } catch (error) {
      if (error instanceof Anthropic.APIUserAbortError) return;
      throw toAnswerModelError(error);
    }
  }
}

export function createAnthropicAnswerModel(options: AnthropicAnswerModelOptions, logger: Logger): AnswerModel {
  // The zero-argument client reads ANTHROPIC_API_KEY (or other configured credentials) itself.
  return new AnthropicAnswerModel(new Anthropic(), options, logger);
}
