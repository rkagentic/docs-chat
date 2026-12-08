import type { AnswerEvent, AnswerModel, AnswerRequest } from "./model.ts";

export const FAKE_ANSWER_PREFIX = "[fake LLM, not Claude]";

const SOURCE_BLOCK = /<source id="(\d+)"[^\n]*>\n([\s\S]*?)\n<\/source>/g;

function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const match = /^(.{20,280}?[.!?])(\s|$)/.exec(flat);
  return match?.[1] ?? flat.slice(0, 200);
}

/**
 * Deterministic stand-in for Claude, enabled only with LLM_PROVIDER=fake. It does not generate
 * anything: it quotes the first sentence of the top two sources with citations, prefixed with a
 * marker so its output cannot be mistaken for a real answer. Used for local demos without an API
 * key and for the Docker smoke test.
 */
export class FakeAnswerModel implements AnswerModel {
  readonly provider = "fake";
  readonly model = "fake-extractive";

  async *stream(request: AnswerRequest, signal?: AbortSignal): AsyncIterable<AnswerEvent> {
    const last = request.messages.at(-1);
    const prompt = typeof last?.content === "string" ? last.content : "";
    const sources = [...prompt.matchAll(SOURCE_BLOCK)].slice(0, 2);

    const answer =
      sources.length === 0
        ? `${FAKE_ANSWER_PREFIX} The documents don't cover this.`
        : `${FAKE_ANSWER_PREFIX} ${sources.map((m) => `${firstSentence(m[2] ?? "")} [${m[1]}]`).join(" ")}`;

    for (const word of answer.split(/(?<= )/)) {
      if (signal?.aborted) return;
      yield { type: "text", text: word };
    }
    yield { type: "done", stopReason: "end_turn", model: this.model };
  }
}
