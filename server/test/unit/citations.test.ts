import { describe, expect, it } from "vitest";
import { parseCitationNumbers, resolveCitations, stripCitationMarkers } from "../../src/answer/citations.ts";
import type { SourceRef } from "../../src/store/types.ts";

const source = (n: number): SourceRef => ({
  n,
  chunkId: `c${n}`,
  documentId: "d1",
  documentTitle: "Doc",
  headingPath: ["Doc"],
  text: `text ${n}`,
});

describe("parseCitationNumbers", () => {
  it("finds single, grouped, adjacent and range citations in first-seen order", () => {
    expect(parseCitationNumbers("A [2]. B [1, 3]. C [1][4]. D [5-7]. E [8; 2].")).toEqual([2, 1, 3, 4, 5, 6, 7, 8]);
  });

  it("ignores non-numeric brackets and markdown links", () => {
    expect(parseCitationNumbers("See [the docs] and [x](http://a) or array[i].")).toEqual([]);
  });

  it("does not expand descending or huge ranges", () => {
    expect(parseCitationNumbers("[3-1] [1-500]")).toEqual([]);
  });
});

describe("resolveCitations", () => {
  it("maps cited numbers to sources and reports unknown numbers", () => {
    const sources = [source(1), source(2), source(3)];
    const { citations, unknown } = resolveCitations("Yes [3]. Also [1][9].", sources);
    expect(citations.map((c) => c.n)).toEqual([3, 1]);
    expect(unknown).toEqual([9]);
  });

  it("returns nothing when the answer cites nothing", () => {
    expect(resolveCitations("The documents don't cover this.", [source(1)])).toEqual({ citations: [], unknown: [] });
  });
});

describe("stripCitationMarkers", () => {
  it("removes markers and tidies spacing before punctuation", () => {
    expect(stripCitationMarkers("Backups run nightly [1]. Kept 30 days [2, 3] [4].")).toBe(
      "Backups run nightly. Kept 30 days.",
    );
  });
});
