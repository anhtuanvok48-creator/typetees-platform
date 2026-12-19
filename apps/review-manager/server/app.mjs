// The Express app behind server/index.mjs, kept separate so tests can build it.
// Request logs record method, path (query string removed: app proxy signatures,
// shop tokens and customer input never reach the logs), status and duration.

import path from "node:path";
import express from "express";
import compression from "compression";

/** Path without its query string. */
export function safePath(url) {
  const i = String(url).indexOf("?");
  return i === -1 ? String(url) : String(url).slice(0, i);
}

/**
 * @param {{ assetsDir: string, handler: import("express").RequestHandler, logStream?: { write(line: string): void } }} options
 */
export function createApp({ assetsDir, handler, logStream = process.stdout }) {
  const app = express();
  app.disable("x-powered-by");
  // Railway terminates HTTPS at its edge; trust X-Forwarded-Proto so React
  // Router's CSRF origin check sees https:// (same as the Customizer app).
  app.set("trust proxy", true);
  app.use(compression());
  app.use("/assets", express.static(path.join(assetsDir, "assets"), { immutable: true, maxAge: "1y" }));
  app.use(express.static(assetsDir));
  app.use((req, res, next) => {
    const start = Date.now();
    res.on("finish", () => {
      logStream.write(
        JSON.stringify({ level: "info", msg: "http", method: req.method, path: safePath(req.originalUrl), status: res.statusCode, ms: Date.now() - start }) + "\n",
      );
    });
    next();
  });
  app.all("*", handler);
  return app;
}
