import path from "node:path";
import express, { type ErrorRequestHandler, type Request, type Response } from "express";
import multer from "multer";
import { pinoHttp } from "pino-http";
import { z } from "zod";
import { type ChatEvent, ConversationNotFoundError, type ChatService } from "./answer/chat.ts";
import type { RetrievalSettings } from "./config.ts";
import { type DocumentService, UploadRejectedError } from "./ingest/service.ts";
import type { Logger } from "./logger.ts";
import type { Retriever } from "./retrieval/retriever.ts";
import type { ConversationRepository, DocumentRepository } from "./store/types.ts";

export interface AppDeps {
  documents: DocumentRepository;
  documentService: DocumentService;
  conversations: ConversationRepository;
  retriever: Retriever;
  chat: ChatService;
  logger: Logger;
  retrieval: RetrievalSettings;
  maxUploadBytes: number;
  info: { llmProvider: string; llmModel: string; embeddingModel: string };
}

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "must be a 24-character hex id");

const searchBody = z.object({
  query: z.string().trim().min(1).max(2_000),
  mode: z.enum(["vector", "keyword", "hybrid"]).default("hybrid"),
  limit: z.number().int().min(1).max(50).optional(),
});

const chatBody = z.object({
  message: z.string().trim().min(1).max(4_000),
  conversationId: objectId.optional(),
});

class HttpError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issues = result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    throw new HttpError(400, "Invalid request", issues);
  }
  return result.data;
}

function idParam(req: Request): string {
  return parse(objectId, req.params.id);
}

function cleanFilename(raw: string): string {
  const base = path.basename(raw.replace(/\\/g, "/"));
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
  return base.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 200) || "upload.txt";
}

function writeEvent(res: Response, event: ChatEvent): void {
  const { type, ...data } = event;
  res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function createApp(deps: AppDeps): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");
  app.use(
    pinoHttp({
      logger: deps.logger,
      autoLogging: { ignore: (req) => req.url === "/api/health" },
    }),
  );
  app.use(express.json({ limit: "100kb" }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: deps.maxUploadBytes, files: 1, fields: 5 },
    defParamCharset: "utf8",
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      llm: { provider: deps.info.llmProvider, model: deps.info.llmModel },
      embeddingModel: deps.info.embeddingModel,
    });
  });

  app.get("/api/documents", async (_req, res) => {
    res.json({ documents: await deps.documents.list() });
  });

  app.get("/api/documents/:id", async (req, res) => {
    const document = await deps.documents.get(idParam(req));
    if (!document) throw new HttpError(404, "Document not found");
    res.json({ document });
  });

  app.post("/api/documents", upload.single("file"), async (req, res) => {
    if (!req.file) throw new HttpError(400, "Expected a multipart upload with a 'file' field");
    const { document, duplicate } = await deps.documentService.submit(
      cleanFilename(req.file.originalname),
      req.file.buffer,
    );
    res.status(duplicate ? 200 : 202).json({ document, duplicate });
  });

  app.delete("/api/documents/:id", async (req, res) => {
    const deleted = await deps.documentService.delete(idParam(req));
    if (!deleted) throw new HttpError(404, "Document not found");
    res.status(204).end();
  });

  app.post("/api/search", async (req, res) => {
    const body = parse(searchBody, req.body);
    const result = await deps.retriever.search(body.query, {
      mode: body.mode,
      limit: body.limit ?? deps.retrieval.topK,
    });
    res.json(result);
  });

  app.get("/api/conversations/:id", async (req, res) => {
    const conversation = await deps.conversations.get(idParam(req));
    if (!conversation) throw new HttpError(404, "Conversation not found");
    res.json({ conversation });
  });

  app.post("/api/chat", async (req, res) => {
    const body = parse(chatBody, req.body);
    let conversation: Awaited<ReturnType<ChatService["open"]>>;
    try {
      conversation = await deps.chat.open(body.conversationId);
    } catch (error) {
      if (error instanceof ConversationNotFoundError) throw new HttpError(404, "Conversation not found");
      throw error;
    }

    res.status(200).set({
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders();

    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) controller.abort();
    });
    // Comment lines keep proxies from closing the connection while the model is thinking.
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 15_000);
    try {
      for await (const event of deps.chat.answer(conversation, body.message, controller.signal)) {
        if (controller.signal.aborted) break;
        writeEvent(res, event);
      }
    } catch (error) {
      req.log.error({ err: error }, "chat stream failed");
      if (!controller.signal.aborted)
        writeEvent(res, { type: "error", message: "Something went wrong while answering." });
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
  });

  app.use("/api", (_req, _res, next) => next(new HttpError(404, "Not found")));

  const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
    let status = 500;
    let body: { error: string; details?: unknown } = { error: "Internal server error" };
    if (error instanceof HttpError) {
      status = error.status;
      body = { error: error.message, ...(error.details ? { details: error.details } : {}) };
    } else if (error instanceof UploadRejectedError) {
      status = error.status;
      body = { error: error.message };
    } else if (error instanceof multer.MulterError) {
      status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      body = { error: error.code === "LIMIT_FILE_SIZE" ? `File exceeds ${deps.maxUploadBytes} bytes` : error.message };
    } else if (error instanceof SyntaxError && "body" in error) {
      status = 400;
      body = { error: "Malformed JSON body" };
    } else if (typeof error === "object" && error !== null && "type" in error && error.type === "entity.too.large") {
      status = 413;
      body = { error: "Request body too large" };
    }
    if (status >= 500) req.log.error({ err: error }, "request failed");
    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(status).json(body);
  };
  app.use(errorHandler);

  return app;
}
