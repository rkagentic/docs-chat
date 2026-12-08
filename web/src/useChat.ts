import { useCallback, useEffect, useReducer, useRef } from "react";
import { ApiError, type ChatEvent, type SourceRef, streamChat } from "./api.ts";

export type MessageStatus = "streaming" | "done" | "error" | "stopped";

export interface UserMessage {
  id: string;
  role: "user";
  text: string;
}

export interface AssistantMessage {
  id: string;
  role: "assistant";
  text: string;
  status: MessageStatus;
  /** Everything retrieved for this answer, numbered as the model saw it. */
  sources: SourceRef[];
  /** The subset the final answer actually cited. */
  citations: SourceRef[];
  grounded: boolean | null;
  provider: string | null;
  model: string | null;
  error: string | null;
}

export type ChatMessage = UserMessage | AssistantMessage;

export interface ChatState {
  conversationId: string | null;
  messages: ChatMessage[];
  /** Id of the assistant message currently streaming, if any. */
  pending: string | null;
}

export type ChatAction =
  | { type: "start"; question: string; userId: string; assistantId: string }
  | { type: "event"; assistantId: string; event: ChatEvent }
  | { type: "fail"; assistantId: string; message: string }
  | { type: "stopped"; assistantId: string }
  | { type: "finish"; assistantId: string }
  | { type: "reset" };

export const initialChatState: ChatState = { conversationId: null, messages: [], pending: null };

function updateAssistant(
  state: ChatState,
  id: string,
  update: (message: AssistantMessage) => AssistantMessage,
): ChatState {
  return {
    ...state,
    messages: state.messages.map((m) => (m.id === id && m.role === "assistant" ? update(m) : m)),
  };
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "start":
      return {
        ...state,
        pending: action.assistantId,
        messages: [
          ...state.messages,
          { id: action.userId, role: "user", text: action.question },
          {
            id: action.assistantId,
            role: "assistant",
            text: "",
            status: "streaming",
            sources: [],
            citations: [],
            grounded: null,
            provider: null,
            model: null,
            error: null,
          },
        ],
      };
    case "event": {
      const { event } = action;
      if (event.type === "meta") {
        const next = updateAssistant(state, action.assistantId, (m) => ({
          ...m,
          provider: event.provider,
          model: event.model,
        }));
        return { ...next, conversationId: event.conversationId };
      }
      return updateAssistant(state, action.assistantId, (m) => {
        switch (event.type) {
          case "sources":
            return { ...m, sources: event.sources };
          case "delta":
            return { ...m, text: m.text + event.text };
          case "done":
            return { ...m, text: event.answer, citations: event.citations, grounded: event.grounded, status: "done" };
          case "error":
            return { ...m, status: "error", error: event.message };
        }
      });
    }
    case "fail":
      return updateAssistant(state, action.assistantId, (m) => ({ ...m, status: "error", error: action.message }));
    case "stopped":
      return updateAssistant(state, action.assistantId, (m) => ({ ...m, status: "stopped" }));
    case "finish":
      return state.pending === action.assistantId ? { ...state, pending: null } : state;
    case "reset":
      return initialChatState;
  }
}

let nextId = 0;
const newId = (prefix: string) => `${prefix}-${++nextId}`;

/** Chat state plus the streaming request lifecycle (send, stop, start over). */
export function useChat() {
  const [state, dispatch] = useReducer(chatReducer, initialChatState);
  const controllerRef = useRef<AbortController | null>(null);
  const conversationIdRef = useRef<string | null>(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const send = useCallback(async (question: string) => {
    const text = question.trim();
    if (!text || controllerRef.current) return;
    const assistantId = newId("assistant");
    const controller = new AbortController();
    controllerRef.current = controller;
    dispatch({ type: "start", question: text, userId: newId("user"), assistantId });

    let finished = false;
    try {
      const conversationId = conversationIdRef.current ?? undefined;
      for await (const event of streamChat({ message: text, conversationId }, controller.signal)) {
        if (event.type === "meta") conversationIdRef.current = event.conversationId;
        dispatch({ type: "event", assistantId, event });
        if (event.type === "done" || event.type === "error") finished = true;
      }
      if (controller.signal.aborted) dispatch({ type: "stopped", assistantId });
      else if (!finished)
        dispatch({ type: "fail", assistantId, message: "The connection closed before the answer finished." });
    } catch (error) {
      if (controller.signal.aborted) dispatch({ type: "stopped", assistantId });
      else {
        const message = error instanceof ApiError ? error.message : "Could not reach the server.";
        dispatch({ type: "fail", assistantId, message });
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      dispatch({ type: "finish", assistantId });
    }
  }, []);

  const stop = useCallback(() => controllerRef.current?.abort(), []);

  const reset = useCallback(() => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    conversationIdRef.current = null;
    dispatch({ type: "reset" });
  }, []);

  return { ...state, busy: state.pending !== null, send, stop, reset };
}
