import type { SourceRef } from "../store/types.ts";

/** Matches [1], [2, 3], [1-3] and [4; 5] style citation markers. */
export const CITATION_PATTERN = /\[(\d{1,3}(?:\s*(?:[,;]|[-–])\s*\d{1,3})*)\]/g;

function expand(group: string): number[] {
  const numbers: number[] = [];
  for (const part of group.split(/\s*[,;]\s*/)) {
    const range = /^(\d+)\s*[-–]\s*(\d+)$/.exec(part);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      // Guard against "[1-999]" style noise: only expand short, ascending ranges.
      if (end >= start && end - start <= 10) for (let n = start; n <= end; n++) numbers.push(n);
      continue;
    }
    if (/^\d+$/.test(part)) numbers.push(Number(part));
  }
  return numbers;
}

/** Citation numbers in order of first appearance, without duplicates. */
export function parseCitationNumbers(text: string): number[] {
  const seen = new Set<number>();
  for (const match of text.matchAll(CITATION_PATTERN)) {
    for (const n of expand(match[1] ?? "")) seen.add(n);
  }
  return [...seen];
}

export interface ResolvedCitations {
  /** Sources the answer cited, in order of first citation. */
  citations: SourceRef[];
  /** Numbers the answer cited that match no source. */
  unknown: number[];
}

export function resolveCitations(text: string, sources: readonly SourceRef[]): ResolvedCitations {
  const byNumber = new Map(sources.map((s) => [s.n, s]));
  const citations: SourceRef[] = [];
  const unknown: number[] = [];
  for (const n of parseCitationNumbers(text)) {
    const source = byNumber.get(n);
    if (source) citations.push(source);
    else unknown.push(n);
  }
  return { citations, unknown };
}

/** Removes citation markers, e.g. from earlier answers replayed as conversation history. */
export function stripCitationMarkers(text: string): string {
  return text
    .replace(CITATION_PATTERN, "")
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
