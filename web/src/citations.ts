/**
 * Citation markers as the server parses them (server/src/answer/citations.ts): [1], [2, 3],
 * [1-3], [4; 5]. Kept in sync by the tests on both sides.
 */
const CITATION_PATTERN = /\[(\d{1,3}(?:\s*(?:[,;]|[-–])\s*\d{1,3})*)\]/g;

/** `start` is the segment's offset in the answer; it is stable while a streamed answer grows. */
export type AnswerSegment =
  { type: "text"; start: number; text: string } | { type: "citation"; start: number; raw: string; numbers: number[] };

export function expandCitation(group: string): number[] {
  const numbers: number[] = [];
  for (const part of group.split(/\s*[,;]\s*/)) {
    const range = /^(\d+)\s*[-–]\s*(\d+)$/.exec(part);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      if (end >= start && end - start <= 10) for (let n = start; n <= end; n++) numbers.push(n);
      continue;
    }
    if (/^\d+$/.test(part)) numbers.push(Number(part));
  }
  return numbers;
}

/** Splits answer text into plain text and citation markers, so markers can be rendered as buttons. */
export function splitCitations(text: string): AnswerSegment[] {
  const segments: AnswerSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(CITATION_PATTERN)) {
    const index = match.index;
    if (index > last) segments.push({ type: "text", start: last, text: text.slice(last, index) });
    segments.push({ type: "citation", start: index, raw: match[0], numbers: expandCitation(match[1] ?? "") });
    last = index + match[0].length;
  }
  if (last < text.length) segments.push({ type: "text", start: last, text: text.slice(last) });
  return segments;
}
