import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useChat } from "../useChat.ts";
import { AssistantMessageView } from "./AssistantMessageView.tsx";

export function ChatPanel({ readyDocuments }: { readyDocuments: number }) {
  const { messages, busy, send, stop, reset } = useChat();
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  const last = messages.at(-1);
  const lastText = last?.text ?? "";
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll whenever the conversation grows
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messages.length, lastText]);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!draft.trim() || busy) return;
    void send(draft);
    setDraft("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) submit(event);
  };

  let status = "";
  if (busy) status = "Answering…";
  else if (last?.role === "assistant" && last.status === "done") status = "Answer ready.";

  return (
    <section className="panel chat" aria-labelledby="chat-heading">
      <div className="panel-header">
        <h2 id="chat-heading">Chat</h2>
        <button type="button" className="secondary" onClick={reset} disabled={messages.length === 0}>
          New conversation
        </button>
      </div>

      <div className="messages">
        {messages.length === 0 ? (
          <p className="muted empty">
            {readyDocuments > 0
              ? "Ask a question about your documents. Answers cite the passages they come from."
              : "Upload a Markdown or text document, then ask a question about it."}
          </p>
        ) : (
          <ol className="message-list" aria-label="Conversation">
            {messages.map((message) => (
              <li key={message.id}>
                {message.role === "user" ? (
                  <div className="message user">
                    <p className="message-author">You</p>
                    <p className="user-text">{message.text}</p>
                  </div>
                ) : (
                  <AssistantMessageView message={message} />
                )}
              </li>
            ))}
          </ol>
        )}
        <div ref={endRef} />
      </div>

      <p className="visually-hidden" role="status">
        {status}
      </p>

      <form className="composer" onSubmit={submit}>
        <label htmlFor="question" className="visually-hidden">
          Ask a question
        </label>
        <textarea
          id="question"
          rows={2}
          placeholder="Ask a question… (Enter to send, Shift+Enter for a new line)"
          value={draft}
          maxLength={4000}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {busy ? (
          <button type="button" className="secondary" onClick={stop}>
            Stop
          </button>
        ) : (
          <button type="submit" disabled={!draft.trim()}>
            Send
          </button>
        )}
      </form>
    </section>
  );
}
