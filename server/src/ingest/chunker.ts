/**
 * Heading-aware chunker for Markdown and plain text.
 *
 * Markdown is split into sections at ATX headings (`#` .. `######`), ignoring `#` lines inside
 * fenced code blocks. Each section keeps its heading path (e.g. ["Setup", "Mounting"]). A section
 * that fits in `maxChars` becomes one chunk; a longer one is split on paragraph, then sentence
 * (or line, for code and lists), then word boundaries, and consecutive chunks of the same section
 * share up to `overlapChars` of trailing text. Chunks never span two sections.
 */

export type SourceFormat = "markdown" | "text";

export interface ChunkerOptions {
  maxChars: number;
  overlapChars: number;
}

export interface TextChunk {
  ordinal: number;
  headingPath: string[];
  text: string;
}

interface Section {
  headingPath: string[];
  body: string;
}

interface Unit {
  text: string;
  /** Separator placed before this unit when it follows another unit in the same chunk. */
  joiner: string;
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const ATX_HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s+/;
const SENTENCE_BOUNDARY = /(?<=[.!?])\s+(?=["'([]?[A-Z0-9])/;

/** Tracks fenced code blocks: returns the open fence after `line` and whether `line` is a fence. */
function trackFence(line: string, open: string | undefined): { open: string | undefined; isFence: boolean } {
  const match = FENCE.exec(line);
  if (!match) return { open, isFence: false };
  const marker = match[1] ?? "";
  if (!open) return { open: marker, isFence: true };
  if (marker[0] === open[0] && marker.length >= open.length) return { open: undefined, isFence: true };
  return { open, isFence: true };
}

export function normalizeText(raw: string): string {
  let text = raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  // Drop YAML front matter; it is metadata, not prose.
  const frontMatter = /^---\n[\s\S]*?\n---\n/.exec(text);
  if (frontMatter) text = text.slice(frontMatter[0].length);
  return text;
}

export function cleanHeading(raw: string): string {
  return raw
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*|__|\*|_/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .trim();
}

/** First level-1 heading of a Markdown document, if any. */
export function extractTitle(content: string): string | undefined {
  let fence: string | undefined;
  for (const line of normalizeText(content).split("\n")) {
    const tracked = trackFence(line, fence);
    const insideOrOnFence = tracked.isFence || fence !== undefined;
    fence = tracked.open;
    if (insideOrOnFence) continue;
    const h = ATX_HEADING.exec(line);
    if (h && h[1] === "#") {
      const title = cleanHeading(h[2] ?? "");
      if (title) return title;
    }
  }
  return undefined;
}

export function splitSections(content: string, format: SourceFormat): Section[] {
  const text = normalizeText(content);
  if (format === "text") return [{ headingPath: [], body: text.trim() }];

  const sections: Section[] = [];
  const stack: { level: number; title: string }[] = [];
  let lines: string[] = [];
  let fence: string | undefined;

  const flush = () => {
    const body = lines.join("\n").trim();
    if (body) sections.push({ headingPath: stack.map((h) => h.title), body });
    lines = [];
  };

  for (const line of text.split("\n")) {
    const tracked = trackFence(line, fence);
    const insideOrOnFence = tracked.isFence || fence !== undefined;
    fence = tracked.open;
    const heading = insideOrOnFence ? null : ATX_HEADING.exec(line);
    if (heading) {
      flush();
      const level = (heading[1] ?? "#").length;
      while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= level) stack.pop();
      stack.push({ level, title: cleanHeading(heading[2] ?? "") || "(untitled)" });
      continue;
    }
    lines.push(line);
  }
  flush();
  return sections;
}

/** Split a section body into blocks at blank lines, keeping fenced code blocks whole. */
export function splitBlocks(body: string): string[] {
  const blocks: string[] = [];
  let current: string[] = [];
  let fence: string | undefined;
  const flush = () => {
    const block = current.join("\n").trim();
    if (block) blocks.push(block);
    current = [];
  };
  for (const line of body.split("\n")) {
    const tracked = trackFence(line, fence);
    const insideOrOnFence = tracked.isFence || fence !== undefined;
    fence = tracked.open;
    if (!insideOrOnFence && line.trim() === "") {
      flush();
      continue;
    }
    current.push(line);
  }
  flush();
  return blocks;
}

function hardSplit(text: string, maxChars: number): string[] {
  const pieces: string[] = [];
  let rest = text.trim();
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf(" ", maxChars);
    if (cut <= 0) cut = maxChars;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

function blockToUnits(block: string, maxChars: number): Unit[] {
  if (block.length <= maxChars) return [{ text: block, joiner: "\n\n" }];

  const lines = block.split("\n");
  const lineOriented = FENCE.test(lines[0] ?? "") || lines.every((l) => LIST_ITEM.test(l) || /^\s+/.test(l));
  const parts = lineOriented
    ? lines.map((l) => ({ text: l, joiner: "\n" }))
    : block
        .replace(/\s*\n\s*/g, " ")
        .split(SENTENCE_BOUNDARY)
        .map((s) => ({ text: s.trim(), joiner: " " }));

  const units: Unit[] = [];
  for (const part of parts) {
    if (!part.text.trim()) continue;
    if (part.text.length <= maxChars) {
      units.push(part);
    } else {
      for (const piece of hardSplit(part.text, maxChars)) units.push({ text: piece, joiner: " " });
    }
  }
  const first = units[0];
  if (first) first.joiner = "\n\n";
  return units;
}

function render(units: Unit[]): string {
  return units.map((u, i) => (i === 0 ? u.text : u.joiner + u.text)).join("");
}

function overlapTail(units: Unit[], overlapChars: number): Unit[] {
  if (overlapChars <= 0 || units.length === 0) return [];
  const tail: Unit[] = [];
  for (let i = units.length - 1; i >= 0; i--) {
    const unit = units[i];
    if (!unit || render([unit, ...tail]).length > overlapChars) break;
    tail.unshift(unit);
  }
  if (tail.length === units.length) return [];
  if (tail.length > 0) return tail;

  // The last unit alone exceeds the overlap budget: carry its trailing words instead.
  const last = units[units.length - 1];
  if (!last) return [];
  const slice = last.text.slice(-overlapChars);
  const firstSpace = slice.indexOf(" ");
  const words = firstSpace >= 0 ? slice.slice(firstSpace + 1).trim() : "";
  return words ? [{ text: words, joiner: last.joiner }] : [];
}

export function packUnits(units: Unit[], { maxChars, overlapChars }: ChunkerOptions): string[] {
  const chunks: string[] = [];
  let current: Unit[] = [];
  for (const unit of units) {
    if (current.length > 0 && render([...current, unit]).length > maxChars) {
      chunks.push(render(current));
      current = overlapTail(current, overlapChars);
      if (current.length > 0 && render([...current, unit]).length > maxChars) current = [];
    }
    current.push(unit);
  }
  if (current.length > 0) chunks.push(render(current));
  return chunks;
}

export function chunkDocument(content: string, format: SourceFormat, options: ChunkerOptions): TextChunk[] {
  if (options.overlapChars >= options.maxChars) {
    throw new Error("overlapChars must be smaller than maxChars");
  }
  const chunks: TextChunk[] = [];
  for (const section of splitSections(content, format)) {
    const units = splitBlocks(section.body).flatMap((b) => blockToUnits(b, options.maxChars));
    for (const text of packUnits(units, options)) {
      chunks.push({ ordinal: chunks.length, headingPath: section.headingPath, text });
    }
  }
  return chunks;
}

/**
 * Text that is embedded for a chunk: document title and heading path give the embedding model
 * the context a bare paragraph lacks.
 */
export function embeddingInput(documentTitle: string, chunk: Pick<TextChunk, "headingPath" | "text">): string {
  const path = chunk.headingPath[0] === documentTitle ? chunk.headingPath.slice(1) : chunk.headingPath;
  const header = [documentTitle, ...path].join(" > ");
  return `${header}\n\n${chunk.text}`;
}
