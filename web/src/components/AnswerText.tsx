import { Fragment } from "react";
import type { SourceRef } from "../api.ts";
import { splitCitations } from "../citations.ts";

/** Heading path under the document title; the top-level heading is usually the title itself. */
export function sectionPath(source: SourceRef): string {
  const path = source.headingPath[0] === source.documentTitle ? source.headingPath.slice(1) : source.headingPath;
  return path.join(" › ");
}

export function sourceLabel(source: SourceRef): string {
  const section = sectionPath(source);
  return section ? `${source.documentTitle}, ${section}` : source.documentTitle;
}

interface AnswerTextProps {
  text: string;
  sources: readonly SourceRef[];
  activeSource: number | null;
  /** id of the element that shows the selected source, for aria-controls. */
  snippetId: string;
  onCite: (n: number) => void;
}

/** Renders answer text with each known citation number as a button that reveals its source. */
export function AnswerText({ text, sources, activeSource, snippetId, onCite }: AnswerTextProps) {
  const byNumber = new Map(sources.map((s) => [s.n, s]));
  return (
    <div className="answer-text">
      {splitCitations(text).map((segment) => {
        if (segment.type === "text") return <Fragment key={segment.start}>{segment.text}</Fragment>;
        const known = segment.numbers.filter((n) => byNumber.has(n));
        // Markers that point at no retrieved source stay as plain text rather than dead buttons.
        if (known.length === 0) return <Fragment key={segment.start}>{segment.raw}</Fragment>;
        return (
          <span key={segment.start} className="citation">
            [
            {known.map((n, j) => {
              const source = byNumber.get(n);
              return (
                <Fragment key={n}>
                  {j > 0 && ", "}
                  <button
                    type="button"
                    className="cite"
                    aria-expanded={activeSource === n}
                    aria-controls={snippetId}
                    aria-label={`Source ${n}: ${source ? sourceLabel(source) : ""}`}
                    title={source ? sourceLabel(source) : undefined}
                    onClick={() => onCite(n)}
                  >
                    {n}
                  </button>
                </Fragment>
              );
            })}
            ]
          </span>
        );
      })}
    </div>
  );
}
