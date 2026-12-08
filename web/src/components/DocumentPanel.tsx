import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, type DocumentStatus, type DocumentSummary } from "../api.ts";

const POLL_MS = 1500;
const ACCEPT = ".md,.markdown,.txt,text/markdown,text/plain";

const STATUS_LABEL: Record<DocumentStatus, string> = {
  pending: "Queued",
  processing: "Indexing",
  ready: "Ready",
  failed: "Failed",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const errorMessage = (error: unknown) => (error instanceof ApiError ? error.message : "Could not reach the server.");

export function DocumentPanel({ onChange }: { onChange?: (documents: DocumentSummary[]) => void }) {
  const [documents, setDocuments] = useState<DocumentSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  const refresh = useCallback(async () => {
    try {
      const list = await api.listDocuments();
      setDocuments(list);
      setLoadError(null);
      onChangeRef.current?.(list);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Poll while anything is still being ingested.
  const inProgress = documents?.some((d) => d.status === "pending" || d.status === "processing") ?? false;
  useEffect(() => {
    if (!inProgress) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [inProgress, refresh]);

  const upload = async (event: FormEvent) => {
    event.preventDefault();
    const files = [...(fileInput.current?.files ?? [])];
    if (files.length === 0) {
      setNotice({ kind: "alert", text: "Choose a .md or .txt file first." });
      return;
    }
    setUploading(true);
    const messages: string[] = [];
    let failed = false;
    for (const file of files) {
      try {
        const { duplicate, document } = await api.uploadDocument(file);
        messages.push(
          duplicate ? `“${document.title}” is already in the library.` : `Uploaded “${file.name}”. Indexing…`,
        );
      } catch (error) {
        failed = true;
        messages.push(`${file.name}: ${errorMessage(error)}`);
      }
    }
    setNotice({ kind: failed ? "alert" : "status", text: messages.join(" ") });
    if (fileInput.current) fileInput.current.value = "";
    setUploading(false);
    await refresh();
  };

  const remove = async (document: DocumentSummary) => {
    if (!window.confirm(`Delete “${document.title}” and its search index entries?`)) return;
    try {
      await api.deleteDocument(document.id);
      setNotice({ kind: "status", text: `Deleted “${document.title}”.` });
    } catch (error) {
      setNotice({ kind: "alert", text: errorMessage(error) });
    }
    await refresh();
  };

  return (
    <section className="panel documents" aria-labelledby="documents-heading">
      <div className="panel-header">
        <h2 id="documents-heading">Documents</h2>
      </div>

      <form className="upload" onSubmit={upload}>
        <label htmlFor="document-file">Add Markdown or text files</label>
        <div className="upload-row">
          <input id="document-file" ref={fileInput} type="file" accept={ACCEPT} multiple disabled={uploading} />
          <button type="submit" disabled={uploading}>
            {uploading ? "Uploading…" : "Upload"}
          </button>
        </div>
      </form>

      <div aria-live="polite" className="notice-region">
        {notice?.kind === "status" && <p className="notice">{notice.text}</p>}
      </div>
      {notice?.kind === "alert" && (
        <p className="error" role="alert">
          {notice.text}
        </p>
      )}
      {loadError && (
        <p className="error" role="alert">
          Couldn’t load documents: {loadError}
        </p>
      )}

      {documents === null ? (
        !loadError && <p className="muted">Loading…</p>
      ) : documents.length === 0 ? (
        <p className="muted">No documents yet.</p>
      ) : (
        <ul className="document-list" aria-label="Uploaded documents">
          {documents.map((document) => (
            <li key={document.id} className="document">
              <div className="document-main">
                <p className="document-title">{document.title}</p>
                <p className="document-meta">
                  {document.filename} · {formatBytes(document.sizeBytes)}
                  {document.status === "ready" &&
                    ` · ${document.chunkCount} ${document.chunkCount === 1 ? "chunk" : "chunks"}`}
                </p>
                {document.status === "failed" && document.error && <p className="error small">{document.error}</p>}
              </div>
              <span className={`badge badge-${document.status}`}>{STATUS_LABEL[document.status]}</span>
              <button
                type="button"
                className="icon-button"
                aria-label={`Delete ${document.title}`}
                onClick={() => void remove(document)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
