import { describe, expect, it } from "vitest";
import express from "express";
import morgan from "morgan";
import type { AddressInfo } from "node:net";
import { REDACTED, safeTinyFormat, safeUrl } from "../safe-url.mjs";

describe("safeUrl", () => {
  it("hides design access tokens but keeps the path", () => {
    expect(safeUrl("/proxy/designs/cmx123?token=abcSECRET&_fd=0&shop=a.myshopify.com")).toBe(
      `/proxy/designs/cmx123?token=${REDACTED}&_fd=0&shop=a.myshopify.com`,
    );
  });

  it("hides signed file link signatures, keeps the expiry", () => {
    expect(safeUrl("/files/f1?exp=1797063964&sig=iOG1UXBzp3")).toBe(`/files/f1?exp=1797063964&sig=${REDACTED}`);
  });

  it("hides Shopify proxy signatures, session tokens, HMACs and customer ids", () => {
    const out = safeUrl(
      "/proxy/uploads?shop=a.myshopify.com&logged_in_customer_id=42&path_prefix=%2Fapps%2Ftypetees&timestamp=1&signature=deadbeef",
    );
    expect(out).not.toMatch(/deadbeef|customer_id=42/);
    expect(out).toContain("path_prefix=%2Fapps%2Ftypetees");
    expect(out).toContain("shop=a.myshopify.com");
    const admin = safeUrl("/app?embedded=1&hmac=ff00&host=abc&id_token=eyJhbGciOi.payload.sig&session=s1&shop=a.myshopify.com");
    expect(admin).not.toMatch(/ff00|eyJhbGciOi|session=s1/);
    expect(admin).toContain("host=abc");
    expect(safeUrl("/auth/callback?code=c0de&state=st4te&shop=a")).toBe(`/auth/callback?code=${REDACTED}&state=${REDACTED}&shop=a`);
  });

  it("matches keys case-insensitively and when URL-encoded", () => {
    expect(safeUrl("/x?TOKEN=a&%74oken=b")).toBe(`/x?TOKEN=${REDACTED}&%74oken=${REDACTED}`);
  });

  it("leaves URLs without sensitive values untouched", () => {
    expect(safeUrl("/healthz")).toBe("/healthz");
    expect(safeUrl("/proxy/fonts/inter.ttf?shop=a&timestamp=1")).toBe("/proxy/fonts/inter.ttf?shop=a&timestamp=1");
    expect(safeUrl("/x?flag&token")).toBe("/x?flag&token");
    expect(safeUrl("")).toBe("");
  });
});

describe("request log format", () => {
  it("writes method, safe URL, status and time, and never the token", async () => {
    const lines: string[] = [];
    const app = express();
    app.use(morgan(safeTinyFormat, { stream: { write: (l: string) => void lines.push(l) } }));
    app.get("/proxy/designs/:id", (_req, res) => void res.status(404).json({ error: "not found" }));
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    await fetch(`http://127.0.0.1:${port}/proxy/designs/cmx1?token=TOPSECRET&shop=a.myshopify.com`);
    await new Promise<void>((r) => server.close(() => r()));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(new RegExp(`^GET /proxy/designs/cmx1\\?token=\\[redacted\\]&shop=a.myshopify.com 404 \\d+ - [\\d.]+ ms`));
    expect(lines[0]).not.toContain("TOPSECRET");
  });
});
