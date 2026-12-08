import type { RetrievalSettings } from "../config.ts";
import type { Logger } from "../logger.ts";
import type { Retriever } from "../retrieval/retriever.ts";
import type { ConversationRepository, ConversationTurn, SourceRef } from "../store/types.ts";
import { resolveCitations } from "./citations.ts";
import { type AnswerModel, AnswerModelError } from "./model.ts";
import { buildAnswerRequest, buildRetrievalQuery, NOT_IN_DOCUMENTS_ANSWER, recentHistory } from "./prompt.ts";

export type ChatEvent =
  | { type: "meta"; conversationId: string; provider: string; model: string }
  | { type: "sources"; sources: SourceRef[] }
  | { type: "delta"; text: string }
  | {
      type: "done";
      answer: string;
      citations: SourceRef[];
      /** False when no retrieved source backs the answer (nothing relevant found, or nothing cited). */
      grounded: boolean;
      stopReason: string | null;
    }
  | { type: "error"; message: string };

export class ConversationNotFoundError extends Error {}

export interface ChatServiceDeps {
  retriever: Retriever;
  conversations: ConversationRepository;
  answerModel: AnswerModel;
  retrieval: RetrievalSettings;
  historyTurns: number;
  logger: Logger;
}

export const REFUSAL_ANSWER = "Claude declined to answer this request.";

export class ChatService {
  private readonly deps: ChatServiceDeps;

  constructor(deps: ChatServiceDeps) {
    this.deps = deps;
  }

  /** Resolves (or creates) the conversation up front so callers can 404 before streaming. */
  async open(conversationId: string | undefined): Promise<{ id: string; turns: ConversationTurn[] }> {
    if (!conversationId) {
      const created = await this.deps.conversations.create();
      return { id: created.id, turns: [] };
    }
    const existing = await this.deps.conversations.get(conversationId);
    if (!existing) throw new ConversationNotFoundError(`Conversation ${conversationId} not found`);
    return { id: existing.id, turns: existing.turns };
  }

  async *answer(
    conversation: { id: string; turns: ConversationTurn[] },
    question: string,
    signal?: AbortSignal,
  ): AsyncGenerator<ChatEvent> {
    const { retriever, answerModel, retrieval, logger } = this.deps;
    const log = logger.child({ conversationId: conversation.id });
    yield { type: "meta", conversationId: conversation.id, provider: answerModel.provider, model: answerModel.model };

    const history = recentHistory(conversation.turns, this.deps.historyTurns);
    const query = buildRetrievalQuery(history, question);
    const result = await retriever.search(query, { mode: "hybrid", limit: retrieval.topK });
    const relevant =
      result.results.length > 0 && result.bestVectorScore !== null && result.bestVectorScore >= retrieval.minRelevance;
    log.info({ hits: result.results.length, bestVectorScore: result.bestVectorScore, relevant }, "retrieved context");

    const userTurn: ConversationTurn = { role: "user", content: question, createdAt: new Date() };

    if (!relevant) {
      yield { type: "sources", sources: [] };
      yield { type: "delta", text: NOT_IN_DOCUMENTS_ANSWER };
      await this.save(conversation.id, userTurn, NOT_IN_DOCUMENTS_ANSWER, [], false);
      yield { type: "done", answer: NOT_IN_DOCUMENTS_ANSWER, citations: [], grounded: false, stopReason: null };
      return;
    }

    const sources: SourceRef[] = result.results.map((r, i) => ({
      n: i + 1,
      chunkId: r.chunkId,
      documentId: r.documentId,
      documentTitle: r.documentTitle,
      headingPath: r.headingPath,
      text: r.text,
    }));
    yield { type: "sources", sources };

    let answer = "";
    let stopReason: string | null = null;
    try {
      const request = buildAnswerRequest({ history, sources, question });
      for await (const event of answerModel.stream(request, signal)) {
        if (event.type === "text") {
          answer += event.text;
          yield { type: "delta", text: event.text };
        } else if (event.type === "done") {
          stopReason = event.stopReason;
        }
      }
    } catch (error) {
      log.error({ err: error }, "answer model failed");
      const message =
        error instanceof AnswerModelError ? error.message : "The answer model failed; see the server logs.";
      yield { type: "error", message };
      return;
    }
    if (signal?.aborted) return;

    // A refusal can arrive after partial output; that partial text is not a usable answer.
    if (stopReason === "refusal") answer = REFUSAL_ANSWER;
    const { citations, unknown } = resolveCitations(answer, sources);
    if (unknown.length > 0) log.warn({ unknown }, "answer cited sources that were not provided");

    const grounded = citations.length > 0;
    await this.save(conversation.id, userTurn, answer, citations, grounded);
    yield { type: "done", answer, citations, grounded, stopReason };
  }

  private async save(
    conversationId: string,
    userTurn: ConversationTurn,
    answer: string,
    citations: SourceRef[],
    grounded: boolean,
  ): Promise<void> {
    await this.deps.conversations.appendTurns(conversationId, [
      userTurn,
      { role: "assistant", content: answer, createdAt: new Date(), citations, grounded },
    ]);
  }
}
