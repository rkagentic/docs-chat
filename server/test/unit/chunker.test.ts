import { describe, expect, it } from "vitest";
import {
  chunkDocument,
  cleanHeading,
  embeddingInput,
  extractTitle,
  normalizeText,
  packUnits,
  splitBlocks,
  splitSections,
} from "../../src/ingest/chunker.ts";

const opts = { maxChars: 200, overlapChars: 50 };

describe("splitSections", () => {
  it("tracks nested heading paths and pops back up on shallower headings", () => {
    const md = [
      "# Guide",
      "Intro.",
      "## Setup",
      "Plug it in.",
      "### Wiring",
      "Red to red.",
      "## Usage",
      "Press go.",
    ].join("\n");
    expect(splitSections(md, "markdown")).toEqual([
      { headingPath: ["Guide"], body: "Intro." },
      { headingPath: ["Guide", "Setup"], body: "Plug it in." },
      { headingPath: ["Guide", "Setup", "Wiring"], body: "Red to red." },
      { headingPath: ["Guide", "Usage"], body: "Press go." },
    ]);
  });

  it("ignores # lines inside fenced code blocks", () => {
    const md = ["# Title", "```bash", "# not a heading", "echo hi", "```", "After."].join("\n");
    const sections = splitSections(md, "markdown");
    expect(sections).toHaveLength(1);
    expect(sections[0]?.body).toContain("# not a heading");
    expect(sections[0]?.body).toContain("After.");
  });

  it("skips headings without body text and handles skipped levels", () => {
    const md = ["# A", "## B", "#### D", "Deep text."].join("\n");
    expect(splitSections(md, "markdown")).toEqual([{ headingPath: ["A", "B", "D"], body: "Deep text." }]);
  });

  it("treats plain text as a single section without headings", () => {
    expect(splitSections("# not markdown here\n\nText.", "text")).toEqual([
      { headingPath: [], body: "# not markdown here\n\nText." },
    ]);
  });
});

describe("helpers", () => {
  it("normalizes line endings, BOM and front matter", () => {
    expect(normalizeText("﻿---\ntitle: x\n---\nHello\r\nWorld")).toBe("Hello\nWorld");
  });

  it("cleans inline markdown from headings", () => {
    expect(cleanHeading("**Bold** `code` [link](http://x) _it_")).toBe("Bold code link it");
  });

  it("extracts the first H1 as title, ignoring fenced code", () => {
    expect(extractTitle("```\n# fake\n```\n## Sub\n# Real Title\n")).toBe("Real Title");
    expect(extractTitle("no headings")).toBeUndefined();
  });

  it("keeps fenced code blocks with blank lines in one block", () => {
    const body = "Para one.\n\n```\nline1\n\nline2\n```\n\nPara two.";
    expect(splitBlocks(body)).toEqual(["Para one.", "```\nline1\n\nline2\n```", "Para two."]);
  });

  it("prefixes the embedding input with title and heading path without repeating the title", () => {
    expect(embeddingInput("Guide", { headingPath: ["Guide", "Setup"], text: "Plug it in." })).toBe(
      "Guide > Setup\n\nPlug it in.",
    );
    expect(embeddingInput("notes", { headingPath: [], text: "Hi" })).toBe("notes\n\nHi");
  });
});

describe("packUnits", () => {
  it("carries whole trailing units into the next chunk as overlap", () => {
    const units = ["aaaa aaaa.", "bbbb bbbb.", "cccc cccc.", "dddd dddd."].map((text) => ({ text, joiner: " " }));
    const chunks = packUnits(units, { maxChars: 25, overlapChars: 12 });
    expect(chunks).toEqual(["aaaa aaaa. bbbb bbbb.", "bbbb bbbb. cccc cccc.", "cccc cccc. dddd dddd."]);
  });

  it("does not overlap when overlapChars is 0", () => {
    const units = ["aaaa aaaa.", "bbbb bbbb.", "cccc cccc."].map((text) => ({ text, joiner: " " }));
    expect(packUnits(units, { maxChars: 21, overlapChars: 0 })).toEqual(["aaaa aaaa. bbbb bbbb.", "cccc cccc."]);
  });
});

describe("chunkDocument", () => {
  it("keeps a short section as a single chunk with its heading path", () => {
    const chunks = chunkDocument("# Doc\n\n## Billing\n\nInvoices go out monthly.", "markdown", opts);
    expect(chunks).toEqual([{ ordinal: 0, headingPath: ["Doc", "Billing"], text: "Invoices go out monthly." }]);
  });

  it("splits long sections within maxChars, with overlap, never across sections", () => {
    const sentences = Array.from({ length: 12 }, (_, i) => `Sentence number ${i + 1} talks about valves.`);
    const md = `# Doc\n\n## Long\n\n${sentences.join(" ")}\n\n## Short\n\nTiny.`;
    const chunks = chunkDocument(md, "markdown", opts);

    const long = chunks.filter((c) => c.headingPath.at(-1) === "Long");
    expect(long.length).toBeGreaterThan(1);
    for (const chunk of long) expect(chunk.text.length).toBeLessThanOrEqual(opts.maxChars);
    // Every sentence survives, and consecutive chunks share text.
    for (const s of sentences) expect(long.some((c) => c.text.includes(s))).toBe(true);
    for (let i = 1; i < long.length; i++) {
      const firstSentence = long[i]?.text.split(/(?<=\.) /)[0] ?? "";
      expect(long[i - 1]?.text).toContain(firstSentence);
    }
    expect(chunks.at(-1)).toMatchObject({ headingPath: ["Doc", "Short"], text: "Tiny." });
    expect(chunks.map((c) => c.ordinal)).toEqual(chunks.map((_, i) => i));
  });

  it("hard-splits a single overlong word run at word boundaries", () => {
    const text = Array.from({ length: 80 }, () => "word").join(" ");
    const chunks = chunkDocument(text, "text", opts);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.text.length).toBeLessThanOrEqual(opts.maxChars);
    expect(chunks.every((c) => !c.text.startsWith(" ") && !c.text.endsWith(" "))).toBe(true);
  });

  it("splits long lists by line rather than by sentence", () => {
    const items = Array.from({ length: 20 }, (_, i) => `- item ${i + 1} with some words`);
    const chunks = chunkDocument(`# L\n\n${items.join("\n")}`, "markdown", opts);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      for (const line of chunk.text.split("\n")) expect(line).toMatch(/^- item \d+ with some words$/);
    }
  });

  it("returns no chunks for an empty document", () => {
    expect(chunkDocument("   \n\n", "markdown", opts)).toEqual([]);
  });

  it("rejects an overlap that is not smaller than the chunk size", () => {
    expect(() => chunkDocument("x", "text", { maxChars: 10, overlapChars: 10 })).toThrow();
  });
});
