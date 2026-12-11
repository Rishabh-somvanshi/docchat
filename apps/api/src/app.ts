import express, { type NextFunction, type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import multer from "multer";
import { ZodError } from "zod";
import { authRouter, requireUser } from "./auth.js";
import { documentsRouter } from "./routes/documents.js";
import { chatRouter } from "./routes/chat.js";
import { HttpError } from "./errors.js";
import { config } from "./config.js";
import { providerErrorResponse } from "./errors.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store"); // private data: never cache API responses
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.use("/api/auth", authRouter);
  app.use("/api/documents", requireUser, documentsRouter);
  app.use("/api/conversations", requireUser, chatRouter);

  app.use((_req, _res, next) => next(new HttpError(404, "Not found")));
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? "Invalid request" });
      return;
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof multer.MulterError) {
      const tooBig = err.code === "LIMIT_FILE_SIZE";
      res.status(tooBig ? 413 : 400).json({
        error: tooBig ? `Files can be up to ${config.maxUploadBytes / 1024 / 1024} MB` : err.message,
      });
      return;
    }
    const provider = providerErrorResponse(err);
    if (provider) {
      console.error(`AI provider error ${provider.upstreamStatus ?? ""}:`, (err as Error).message);
      res.status(provider.status).json({ error: provider.message });
      return;
    }
    console.error(err);
    res.status(500).json({ error: "Something went wrong. Try again." });
  });
  return app;
}
