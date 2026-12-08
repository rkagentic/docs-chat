import type { AnswerEvent, AnswerModel, AnswerRequest } from "../../src/answer/model.ts";

type Script = (request: AnswerRequest) => { chunks: string[]; stopReason?: string; error?: Error };

/** AnswerModel test double: replays scripted text chunks and records every request. */
export class ScriptedAnswerModel implements AnswerModel {
  readonly provider = "scripted";
  readonly model = "scripted-test-model";
  readonly requests: AnswerRequest[] = [];
  private readonly script: Script;

  constructor(script: Script | string[]) {
    this.script = Array.isArray(script) ? () => ({ chunks: script }) : script;
  }

  async *stream(request: AnswerRequest): AsyncIterable<AnswerEvent> {
    this.requests.push(request);
    const { chunks, stopReason = "end_turn", error } = this.script(request);
    for (const text of chunks) yield { type: "text", text };
    if (error) throw error;
    yield { type: "done", stopReason, model: this.model };
  }
}
