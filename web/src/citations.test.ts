import { describe, expect, it } from "vitest";
import { expandCitation, splitCitations } from "./citations.ts";

describe("splitCitations", () => {
  it("separates text from citation markers and records offsets", () => {
    expect(splitCitations("Backups run nightly [1] and are kept [2, 3].")).toEqual([
      { type: "text", start: 0, text: "Backups run nightly " },
      { type: "citation", start: 20, raw: "[1]", numbers: [1] },
      { type: "text", start: 23, text: " and are kept " },
      { type: "citation", start: 37, raw: "[2, 3]", numbers: [2, 3] },
      { type: "text", start: 43, text: "." },
    ]);
  });

  it("leaves non-citation brackets and partial markers as text", () => {
    expect(splitCitations("Set mode [auto] then see [1")).toEqual([
      { type: "text", start: 0, text: "Set mode [auto] then see [1" },
    ]);
  });

  it("returns nothing for empty text", () => {
    expect(splitCitations("")).toEqual([]);
  });
});

describe("expandCitation", () => {
  it("expands short ascending ranges and mixed separators like the server", () => {
    expect(expandCitation("1-3")).toEqual([1, 2, 3]);
    expect(expandCitation("4; 6")).toEqual([4, 6]);
    expect(expandCitation("2–4")).toEqual([2, 3, 4]);
    expect(expandCitation("1-99")).toEqual([]);
    expect(expandCitation("5-2")).toEqual([]);
  });
});
