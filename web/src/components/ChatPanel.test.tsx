import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { backupsSource, controllableSse, json, sources, sseResponse, stubFetch } from "../test/fetch.ts";
import { ChatPanel } from "./ChatPanel.tsx";

const CONVERSATION = "65f000000000000000000001";

async function ask(question: string) {
  await userEvent.type(screen.getByLabelText("Ask a question"), question);
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
}

describe("ChatPanel", () => {
  it("streams an answer, then shows the cited passage when a citation is clicked", async () => {
    const stream = controllableSse();
    const fetch = stubFetch(() => stream.response);
    render(<ChatPanel readyDocuments={1} />);

    await ask("How long are backups kept?");
    expect(screen.getByText("How long are backups kept?")).toBeVisible();
    expect(fetch).toHaveBeenCalledWith("/api/chat", expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({ message: "How long are backups kept?" });

    stream.push({ type: "meta", conversationId: CONVERSATION, provider: "anthropic", model: "claude-opus-5-5" });
    stream.push({ type: "sources", sources });
    stream.push({ type: "delta", text: "Backups are kept " });
    expect(await screen.findByText(/Backups are kept/)).toBeVisible();
    expect(screen.getByText("Claude (claude-opus-5-5)")).toBeVisible();
    expect(screen.getByRole("button", { name: "Stop" })).toBeVisible();

    stream.push({ type: "delta", text: "for 30 days [1]." });
    stream.push({
      type: "done",
      answer: "Backups are kept for 30 days [1].",
      citations: [backupsSource],
      grounded: true,
      stopReason: "end_turn",
    });
    stream.close();
    expect(await screen.findByRole("status")).toHaveTextContent("Answer ready.");
    expect(screen.getByRole("button", { name: "Send" })).toBeVisible();

    const citation = screen.getByRole("button", { name: "Source 1: GC-7 Handbook, Maintenance › Backups" });
    await userEvent.click(citation);
    const snippet = screen.getByRole("region", { name: "Source 1" });
    expect(snippet).toHaveTextContent("GC-7 Handbook");
    expect(snippet).toHaveTextContent("Maintenance › Backups");
    expect(snippet).toHaveTextContent("Configuration backups run nightly at 02:00 and are kept for 30 days.");
    expect(citation).toHaveAttribute("aria-expanded", "true");
    expect(citation.getAttribute("aria-controls")).toBe(snippet.id);

    // The source list under the answer offers the same passage, and the close button hides it.
    const list = screen.getByRole("list", { name: "Sources" });
    expect(within(list).getByRole("button", { name: /GC-7 Handbook, Maintenance › Backups/ })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Close source 1" }));
    expect(screen.queryByRole("region", { name: "Source 1" })).toBeNull();
    expect(citation).toHaveAttribute("aria-expanded", "false");
  });

  it("sends follow-up questions in the same conversation", async () => {
    const fetch = stubFetch(() =>
      sseResponse([
        { type: "meta", conversationId: CONVERSATION, provider: "anthropic", model: "claude-opus-5-5" },
        { type: "sources", sources },
        { type: "delta", text: "Nightly [1]." },
        { type: "done", answer: "Nightly [1].", citations: [backupsSource], grounded: true, stopReason: "end_turn" },
      ]),
    );
    render(<ChatPanel readyDocuments={1} />);

    await ask("When do backups run?");
    await screen.findByText("Answer ready.");
    await ask("Where are they stored?");
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
      message: "Where are they stored?",
      conversationId: CONVERSATION,
    });

    await userEvent.click(screen.getByRole("button", { name: "New conversation" }));
    expect(screen.queryByText("When do backups run?")).toBeNull();
  });

  it("says so when nothing relevant was found", async () => {
    const answer = "I couldn't find anything about that in the uploaded documents, so I can't answer it from them.";
    stubFetch(() =>
      sseResponse([
        { type: "meta", conversationId: CONVERSATION, provider: "anthropic", model: "claude-opus-5-5" },
        { type: "sources", sources: [] },
        { type: "delta", text: answer },
        { type: "done", answer, citations: [], grounded: false, stopReason: null },
      ]),
    );
    render(<ChatPanel readyDocuments={1} />);
    await ask("What is the capital of France?");

    expect(await screen.findByText(answer)).toBeVisible();
    expect(screen.getByText("No relevant passages were found in your documents.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Source/ })).toBeNull();
  });

  it("labels answers from the fake model as not coming from Claude", async () => {
    stubFetch(() =>
      sseResponse([
        { type: "meta", conversationId: CONVERSATION, provider: "fake", model: "fake-extractive" },
        { type: "sources", sources },
        { type: "delta", text: "[fake LLM, not Claude] Backups run nightly [1]." },
        {
          type: "done",
          answer: "[fake LLM, not Claude] Backups run nightly [1].",
          citations: [backupsSource],
          grounded: true,
          stopReason: "end_turn",
        },
      ]),
    );
    render(<ChatPanel readyDocuments={1} />);
    await ask("When do backups run?");
    expect(await screen.findByText("Fake LLM (fake-extractive), not Claude")).toBeVisible();
  });

  it("shows server errors from the stream and from the HTTP response", async () => {
    let call = 0;
    stubFetch(() => {
      call += 1;
      if (call === 1) {
        return sseResponse([
          { type: "meta", conversationId: CONVERSATION, provider: "anthropic", model: "claude-opus-5-5" },
          { type: "sources", sources },
          { type: "error", message: "Claude is rate limiting requests. Try again shortly." },
        ]);
      }
      return json({ error: "Conversation not found" }, 404);
    });
    render(<ChatPanel readyDocuments={1} />);

    await ask("First?");
    expect(await screen.findByRole("alert")).toHaveTextContent("Claude is rate limiting requests. Try again shortly.");
    await ask("Second?");
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    expect(screen.getAllByRole("alert")[1]).toHaveTextContent("Conversation not found");
  });

  it("reports a stream that ends without a final event", async () => {
    stubFetch(() =>
      sseResponse([
        { type: "meta", conversationId: CONVERSATION, provider: "anthropic", model: "claude-opus-5-5" },
        { type: "delta", text: "Partial" },
      ]),
    );
    render(<ChatPanel readyDocuments={1} />);
    await ask("Question?");
    expect(await screen.findByRole("alert")).toHaveTextContent("The connection closed before the answer finished.");
  });

  it("stops a streaming answer", async () => {
    const stream = controllableSse();
    stubFetch((_url, init) => {
      init?.signal?.addEventListener("abort", () => stream.close());
      return stream.response;
    });
    render(<ChatPanel readyDocuments={1} />);
    await ask("Question?");
    stream.push({ type: "meta", conversationId: CONVERSATION, provider: "anthropic", model: "claude-opus-5-5" });
    stream.push({ type: "delta", text: "Partial answer" });
    await screen.findByText("Partial answer");

    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByText("Stopped.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Send" })).toBeVisible();
  });

  it("does not send blank questions", async () => {
    const fetch = stubFetch(() => json({}));
    render(<ChatPanel readyDocuments={0} />);
    expect(screen.getByText(/Upload a Markdown or text document/)).toBeVisible();
    await userEvent.type(screen.getByLabelText("Ask a question"), "   {Enter}");
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });
});
