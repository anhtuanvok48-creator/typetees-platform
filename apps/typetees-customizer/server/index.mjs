// Production HTTP server. Same behaviour as `react-router-serve` (compression,
// immutable /assets, static files, request logging), except that request logs
// go through safeUrl so access tokens and signatures never reach the logs.
//
//   node server/index.mjs ./build/server/index.js

import path from "node:path";
import url from "node:url";
import os from "node:os";
import express from "express";
import compression from "compression";
import morgan from "morgan";
import { createRequestHandler } from "@react-router/express";
import { safeTinyFormat } from "./safe-url.mjs";

const buildPath = path.resolve(process.argv[2] ?? "./build/server/index.js");
const build = await import(url.pathToFileURL(buildPath).href);
const assetsDir = path.resolve(path.dirname(buildPath), "..", "client");
const port = Number(process.env.PORT) || 3000;

const app = express();
app.disable("x-powered-by");
app.use(compression());
app.use("/assets", express.static(path.join(assetsDir, "assets"), { immutable: true, maxAge: "1y" }));
app.use(express.static(assetsDir));
app.use(express.static("public", { maxAge: "1h" }));
app.use(morgan(safeTinyFormat));
app.all("*", createRequestHandler({ build, mode: process.env.NODE_ENV }));

const onListen = () => {
  const address =
    process.env.HOST ||
    Object.values(os.networkInterfaces())
      .flat()
      .find((ip) => String(ip?.family).includes("4") && !ip?.internal)?.address;
  console.log(`[typetees-server] http://localhost:${port}${address ? ` (http://${address}:${port})` : ""}`);
};
const server = process.env.HOST ? app.listen(port, process.env.HOST, onListen) : app.listen(port, onListen);
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => server.close(console.error));
