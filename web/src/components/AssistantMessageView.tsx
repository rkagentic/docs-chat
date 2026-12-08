import { useId, useState } from "react";
import type { AssistantMessage } from "../useChat.ts";
import { AnswerText, sourceLabel } from "./AnswerText.tsx";
import { SourceSnippet } from "./SourceSnippet.tsx";

function modelLabel(message: AssistantMessage): string {
  if (message.provider === "fake") return `Fake LLM (${message.model ?? "unknown"}), not Claude`;
  if (message.provider === "anthropic") return `Claude (${message.model ?? "unknown"})`;
  return message.model ?? "Assistant";
}

export function AssistantMessageView({ message }: { message: AssistantMessage }) {
  const [active, setActive] = useState<number | null>(null);
  const snippetId = useId();
  const sourcesHeadingId = useId();
  const toggle = (n: number) => setActive((current) => (current === n ? null : n));
  const activeSource = active === null ? undefined : message.sources.find((s) => s.n === active);
  const waiting = message.status === "streaming" && message.text === "";

  return (
    <article className="message assistant" aria-busy={message.status === "streaming"}>
      <p className="message-author">{modelLabel(message)}</p>
      {waiting ? (
        <p className="muted">{message.sources.length > 0 ? "Writing an answer…" : "Searching your documents…"}</p>
      ) : (
        <AnswerText
          text={message.text}
          sources={message.sources}
          activeSource={active}
          snippetId={snippetId}
          onCite={toggle}
        />
      )}

      {activeSource && <SourceSnippet id={snippetId} source={activeSource} onClose={() => setActive(null)} />}

      {message.status === "error" && (
        <p className="error" role="alert">
          {message.error}
        </p>
      )}
      {message.status === "stopped" && <p className="muted">Stopped.</p>}

      {message.status === "done" && message.citations.length > 0 && (
        <div className="cited">
          <h3 className="cited-heading" id={sourcesHeadingId}>
            Sources
          </h3>
          <ul className="cited-list" aria-labelledby={sourcesHeadingId}>
            {message.citations.map((source) => (
              <li key={source.n}>
                <button
                  type="button"
                  className="source-chip"
                  aria-expanded={active === source.n}
                  aria-controls={snippetId}
                  onClick={() => toggle(source.n)}
                >
                  <span className="snippet-n">[{source.n}]</span> {sourceLabel(source)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {message.status === "done" && message.grounded === false && (
        <p className="note">
          {message.sources.length === 0
            ? "No relevant passages were found in your documents."
            : "This answer doesn't cite any of the retrieved passages."}
        </p>
      )}
    </article>
  );
}
