import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.ts";
import { mean, recallAtK, reciprocalRank } from "../../src/eval/metrics.ts";
import { decodeText, detectFormat, UploadRejectedError } from "../../src/ingest/service.ts";
import { IDENTIFIER_PATTERN } from "../../src/store/mongo.ts";

describe("retrieval metrics", () => {
  const relevant = new Set(["a", "b"]);
  const ranked = [[], ["a"], [], ["a"], ["b"]];

  it("computes recall@k over distinct relevant sections", () => {
    expect(recallAtK(relevant, ranked, 1)).toBe(0);
    expect(recallAtK(relevant, ranked, 2)).toBe(0.5);
    expect(recallAtK(relevant, ranked, 4)).toBe(0.5);
    expect(recallAtK(relevant, ranked, 5)).toBe(1);
    expect(recallAtK(new Set(), ranked, 5)).toBe(0);
  });

  it("computes the reciprocal rank of the first relevant result", () => {
    expect(reciprocalRank(relevant, ranked)).toBe(0.5);
    expect(reciprocalRank(relevant, [[], []])).toBe(0);
    expect(mean([1, 0.5, 0])).toBe(0.5);
    expect(mean([])).toBe(0);
  });
});

describe("loadConfig", () => {
  it("applies defaults", () => {
    const config = loadConfig({});
    expect(config.port).toBe(4100);
    expect(config.llm).toEqual({
      provider: "anthropic",
      model: "claude-opus-5-5",
      effort: "medium",
      maxTokens: 64_000,
      fallbacks: "default",
    });
    expect(config.retrieval).toEqual({ topK: 6, candidates: 20, minRelevance: 0.3 });
  });

  it("parses overrides and rejects invalid values", () => {
    expect(loadConfig({ LLM_PROVIDER: "fake", RETRIEVAL_TOP_K: "3" }).retrieval.topK).toBe(3);
    expect(() => loadConfig({ LLM_PROVIDER: "openai" })).toThrow(/LLM_PROVIDER/);
    expect(() => loadConfig({ CHUNK_MAX_CHARS: "100", CHUNK_OVERLAP_CHARS: "100" })).toThrow(/OVERLAP/);
  });
});

describe("upload validation", () => {
  it("accepts Markdown and text extensions only", () => {
    expect(detectFormat("notes.MD")).toBe("markdown");
    expect(detectFormat("readme.markdown")).toBe("markdown");
    expect(detectFormat("log.txt")).toBe("text");
    expect(() => detectFormat("report.pdf")).toThrow(UploadRejectedError);
  });

  it("rejects invalid UTF-8 and binary content", () => {
    expect(decodeText(new TextEncoder().encode("héllo"))).toBe("héllo");
    expect(() => decodeText(Uint8Array.from([0xff, 0xfe, 0xfd]))).toThrow(/UTF-8/);
    expect(() => decodeText(Uint8Array.from([0x61, 0x00, 0x62]))).toThrow(/binary/);
  });
});

describe("identifier analyzer pattern", () => {
  it("extracts codes, part numbers and versions but not plain words or numbers", () => {
    const tokens = "Error E-214 on the GC-7 hub; replace CR123A cells, use API v1 on port 8088 (2.4 GHz).".match(
      new RegExp(IDENTIFIER_PATTERN, "g"),
    );
    expect(tokens).toEqual(["E-214", "GC-7", "CR123A", "v1"]);
  });
});
