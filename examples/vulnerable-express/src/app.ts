import { patchborn } from "@patchborn/node";
import express, { type ErrorRequestHandler, type Express } from "express";
import { convertFile } from "./routes/convert.js";
import { getFile } from "./routes/files.js";
import { previewUrl } from "./routes/preview.js";
import { getProduct } from "./routes/products.js";
import { searchUsers } from "./routes/search.js";
import { getUsers } from "./routes/users.js";

/**
 * Deliberately vulnerable routes (docs/11 §Vulnerable example app). Error messages are
 * returned verbatim on purpose, as careless apps do.
 */
export function createApp(): Express {
  const app = express();
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.get("/users", getUsers);
  app.get("/products", getProduct);
  app.post("/convert", convertFile);
  app.get("/files", getFile);
  app.post("/preview", previewUrl);
  app.get("/search", searchUsers);

  // Renders requests blocked by the SDK as 403; a pass-through when the SDK is not loaded.
  app.use(patchborn.expressErrorHandler());
  const onError: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: message });
  };
  app.use(onError);
  return app;
}
