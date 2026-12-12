// The Express app behind server/index.mjs, kept separate so tests can build it.

import path from "node:path";
import express from "express";
import compression from "compression";
import morgan from "morgan";
import { safeTinyFormat } from "./safe-url.mjs";

/**
 * @param {{ assetsDir: string, handler: import("express").RequestHandler, logStream?: { write(line: string): void } }} options
 */
export function createApp({ assetsDir, handler, logStream }) {
  const app = express();
  app.disable("x-powered-by");
  // Railway (and most hosts) terminate HTTPS at their edge and forward plain
  // HTTP with X-Forwarded-Proto/Host. Without this, request.url starts with
  // http:// while the browser's Origin is https://, and React Router rejects
  // every admin form POST as a possible CSRF attack (400 "Bad Request").
  app.set("trust proxy", true);
  app.use(compression());
  app.use("/assets", express.static(path.join(assetsDir, "assets"), { immutable: true, maxAge: "1y" }));
  app.use(express.static(assetsDir));
  app.use(express.static("public", { maxAge: "1h" }));
  app.use(morgan(safeTinyFormat, logStream ? { stream: logStream } : undefined));
  app.all("*", handler);
  return app;
}
