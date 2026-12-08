import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { DocumentSummary } from "../api.ts";
import { json, stubFetch } from "../test/fetch.ts";
import { DocumentPanel } from "./DocumentPanel.tsx";

function doc(overrides: Partial<DocumentSummary>): DocumentSummary {
  return {
    id: "65f000000000000000000001",
    filename: "handbook.md",
    title: "Handbook",
    format: "markdown",
    sizeBytes: 2048,
    status: "ready",
    error: null,
    chunkCount: 12,
    embeddingModel: "Xenova/all-MiniLM-L6-v2",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("DocumentPanel", () => {
  it("lists documents with a text status for each", async () => {
    stubFetch(() =>
      json({
        documents: [
          doc({}),
          doc({ id: "65f000000000000000000002", title: "Notes", filename: "notes.txt", status: "processing" }),
          doc({ id: "65f000000000000000000003", title: "Broken", status: "failed", error: "No text to index" }),
        ],
      }),
    );
    render(<DocumentPanel />);

    const list = await screen.findByRole("list", { name: "Uploaded documents" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Handbook");
    expect(items[0]).toHaveTextContent("handbook.md · 2.0 KB · 12 chunks");
    expect(items[0]).toHaveTextContent("Ready");
    expect(items[1]).toHaveTextContent("Indexing");
    expect(items[2]).toHaveTextContent("Failed");
    expect(items[2]).toHaveTextContent("No text to index");
  });

  it("uploads the chosen file as multipart form data and refreshes the list", async () => {
    let documents: DocumentSummary[] = [];
    const fetch = stubFetch((url, init) => {
      if (url === "/api/documents" && init?.method === "POST") {
        const uploaded = doc({ status: "pending", chunkCount: 0 });
        documents = [uploaded];
        return json({ document: uploaded, duplicate: false }, 202);
      }
      return json({ documents });
    });
    render(<DocumentPanel />);
    await screen.findByText("No documents yet.");

    const file = new File(["# Handbook\n\nBackups run nightly."], "handbook.md", { type: "text/markdown" });
    await userEvent.upload(screen.getByLabelText("Add Markdown or text files"), file);
    await userEvent.click(screen.getByRole("button", { name: "Upload" }));

    expect(await screen.findByText("Uploaded “handbook.md”. Indexing…")).toBeVisible();
    const post = fetch.mock.calls.find(([, init]) => init?.method === "POST");
    const body = post?.[1]?.body;
    expect(body).toBeInstanceOf(FormData);
    expect((body as FormData).get("file")).toMatchObject({ name: "handbook.md" });
    expect(await screen.findByText("Queued")).toBeVisible();
  });

  it("shows upload errors from the API", async () => {
    stubFetch((_url, init) =>
      init?.method === "POST"
        ? json({ error: "Unsupported file type. Upload .md, .markdown or .txt files." }, 415)
        : json({ documents: [] }),
    );
    render(<DocumentPanel />);
    await screen.findByText("No documents yet.");

    await userEvent.upload(
      screen.getByLabelText("Add Markdown or text files"),
      new File(["x"], "notes.md", { type: "text/markdown" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Upload" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "notes.md: Unsupported file type. Upload .md, .markdown or .txt files.",
    );
  });

  it("deletes a document after confirmation", async () => {
    let documents = [doc({})];
    const fetch = stubFetch((_url, init) => {
      if (init?.method === "DELETE") {
        documents = [];
        return new Response(null, { status: 204 });
      }
      return json({ documents });
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<DocumentPanel />);

    await userEvent.click(await screen.findByRole("button", { name: "Delete Handbook" }));
    await waitFor(() => expect(screen.getByText("No documents yet.")).toBeVisible());
    expect(fetch).toHaveBeenCalledWith("/api/documents/65f000000000000000000001", { method: "DELETE" });
  });
});
