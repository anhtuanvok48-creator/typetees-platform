import { describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { createRequestHandler } from "@react-router/express";
import { createApp } from "../app.mjs";

// A minimal React Router build with one route that has an action, enough to
// run the real request handler and its CSRF origin check.
const build = {
  mode: "production",
  basename: "/",
  publicPath: "/",
  assetsBuildDirectory: "build/client",
  entry: { module: { default: () => new Response("") } },
  routes: {
    root: { id: "root", path: "", module: { action: () => Response.json({ ok: true }) } },
  },
  assets: { entry: { module: "", imports: [] }, routes: {}, url: "", version: "1" },
  future: {},
  ssr: true,
  isSpaMode: false,
  prerender: [],
  routeDiscovery: { mode: "lazy", manifestPath: "/__manifest" },
} as never;

async function post(headers: Record<string, string>) {
  const app = createApp({ assetsDir: "/nonexistent", handler: createRequestHandler({ build }), logStream: { write() {} } });
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/_root.data`, {
      method: "POST",
      // fetch() cannot override Host (127.0.0.1:<port>), so the public host comes
      // as X-Forwarded-Host, with :443 so the test port is not carried over.
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Forwarded-Host": "app.typetees.com:443", ...headers },
      body: "a=1",
    });
    return res.status;
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

describe("server behind an HTTPS proxy", () => {
  it("accepts admin form posts from the https origin when the host forwards https", async () => {
    expect(await post({ Origin: "https://app.typetees.com", "X-Forwarded-Proto": "https" })).toBe(200);
  });

  it("rejects the same post without the forwarded protocol (the bug this guards)", async () => {
    expect(await post({ Origin: "https://app.typetees.com" })).toBe(400);
  });

  it("still rejects posts from another origin", async () => {
    expect(await post({ Origin: "https://evil.example", "X-Forwarded-Proto": "https" })).toBe(400);
  });
});
