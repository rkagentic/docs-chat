import type { SourceRef } from "../api.ts";
import { sectionPath } from "./AnswerText.tsx";

interface SourceSnippetProps {
  id: string;
  source: SourceRef;
  onClose: () => void;
}

/** The retrieved passage behind a citation, shown inline under the answer. */
export function SourceSnippet({ id, source, onClose }: SourceSnippetProps) {
  const section = sectionPath(source);
  return (
    <section id={id} className="snippet" aria-label={`Source ${source.n}`}>
      <div className="snippet-header">
        <p className="snippet-title">
          <span className="snippet-n">[{source.n}]</span> {source.documentTitle}
          {section && <span className="snippet-section"> · {section}</span>}
        </p>
        <button type="button" className="icon-button" aria-label={`Close source ${source.n}`} onClick={onClose}>
          ×
        </button>
      </div>
      <blockquote className="snippet-text">{source.text}</blockquote>
    </section>
  );
}
