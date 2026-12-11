import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import { ImageError, normalizeUpload } from "../images.server";
import { assertSafeKey, LocalDiskStorage, S3Storage, s3ClientConfig } from "../storage.server";
import { signFile, verifyFileSignature } from "../signing.server";
import { productionConfigIssues } from "../config.server";
import { checkHealth } from "../health.server";

process.env.FILE_SIGNING_SECRET = "test-secret";

const png = (w: number, h: number, alpha = true) =>
  sharp({ create: { width: w, height: h, channels: alpha ? 4 : 3, background: { r: 10, g: 120, b: 60, alpha: 0.5 } } })
    .png()
    .toBuffer();

describe("normalizeUpload", () => {
  it("re-encodes PNG and reports dimensions and hash", async () => {
    const out = await normalizeUpload(await png(40, 20), 1_000_000);
    expect(out).toMatchObject({ mimeType: "image/png", width: 40, height: 20 });
    expect(out.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("keeps JPEG as JPEG, strips EXIF and applies orientation", async () => {
    const jpeg = await sharp({ create: { width: 30, height: 10, channels: 3, background: "#fff" } })
      .jpeg()
      .withMetadata({ orientation: 6, exif: { IFD0: { Copyright: "secret-gps-holder" } } })
      .toBuffer();
    const out = await normalizeUpload(jpeg, 1_000_000);
    expect(out.mimeType).toBe("image/jpeg");
    expect([out.width, out.height]).toEqual([10, 30]); // rotated
    const meta = await sharp(out.bytes).metadata();
    expect(meta.exif).toBeUndefined();
    expect(out.bytes.includes(Buffer.from("secret-gps-holder"))).toBe(false);
  });

  it("converts WebP to PNG", async () => {
    const webp = await sharp(await png(8, 8)).webp().toBuffer();
    expect((await normalizeUpload(webp, 1_000_000)).mimeType).toBe("image/png");
  });

  it("rejects non-images, SVG, empty and oversized files", async () => {
    await expect(normalizeUpload(Buffer.from("hello"), 1000)).rejects.toBeInstanceOf(ImageError);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
    await expect(normalizeUpload(svg, 10_000)).rejects.toThrow(/PNG, JPEG or WebP/);
    await expect(normalizeUpload(Buffer.alloc(0), 1000)).rejects.toThrow(/empty/);
    await expect(normalizeUpload(await png(100, 100), 10)).rejects.toMatchObject({ status: 413 });
  });
});

describe("LocalDiskStorage", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tt-storage-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const store = new LocalDiskStorage(dir);

  it("round-trips, returns null for missing, deletes", async () => {
    await store.put("shop/upload/2026-12/a.png", Buffer.from("x"));
    expect((await store.get("shop/upload/2026-12/a.png"))?.toString()).toBe("x");
    await store.delete("shop/upload/2026-12/a.png");
    expect(await store.get("shop/upload/2026-12/a.png")).toBeNull();
  });

  it("refuses path traversal and odd keys", async () => {
    expect(() => assertSafeKey("../etc/passwd")).toThrow();
    expect(() => assertSafeKey("/abs")).toThrow();
    expect(() => assertSafeKey("a//b")).toThrow();
    await expect(store.get("a/../../x")).rejects.toThrow();
  });
});

describe("file URL signatures", () => {
  it("verifies valid signatures and rejects tampering and expiry", () => {
    const now = Date.now();
    const { exp, sig } = signFile("f1", 60, now);
    expect(verifyFileSignature("f1", exp, sig, now)).toBe(true);
    expect(verifyFileSignature("f2", exp, sig, now)).toBe(false);
    expect(verifyFileSignature("f1", exp + 1, sig, now)).toBe(false);
    expect(verifyFileSignature("f1", exp, sig + "x", now)).toBe(false);
    expect(verifyFileSignature("f1", exp, sig, now + 61_000)).toBe(false);
    expect(verifyFileSignature("f1", "abc", sig, now)).toBe(false);
  });
});

describe("production config check", () => {
  it("is silent outside production", () => {
    expect(productionConfigIssues({ NODE_ENV: "development" })).toEqual([]);
  });

  it("flags missing credentials, tunnel URLs and weak signing secrets", () => {
    const issues = productionConfigIssues({ NODE_ENV: "production", SHOPIFY_APP_URL: "https://abc.trycloudflare.com", FILE_SIGNING_SECRET: "short" });
    const errors = issues.filter((i) => i.level === "error").map((i) => i.message);
    expect(errors.some((m) => m.startsWith("SHOPIFY_API_KEY"))).toBe(true);
    expect(errors.some((m) => m.includes("development or placeholder"))).toBe(true);
    expect(errors.some((m) => m.includes("shorter than 32"))).toBe(true);
  });

  it("only warns for a complete production setup", () => {
    const issues = productionConfigIssues({
      NODE_ENV: "production",
      SHOPIFY_API_KEY: "k",
      SHOPIFY_API_SECRET: "s",
      SHOPIFY_APP_URL: "https://app.typetees.com",
      FILE_SIGNING_SECRET: "x".repeat(48),
      S3_BUCKET: "b",
      S3_ACCESS_KEY_ID: "a",
      S3_SECRET_ACCESS_KEY: "s",
      R2_ACCOUNT_ID: "acct",
      DATABASE_URL: "postgresql://u:p@postgres.railway.internal:5432/railway",
    });
    expect(issues).toEqual([]);
  });

  it("requires Postgres, real file storage and complete R2 credentials", () => {
    const base = { NODE_ENV: "production", SHOPIFY_API_KEY: "k", SHOPIFY_API_SECRET: "s", SHOPIFY_APP_URL: "https://app.typetees.com", FILE_SIGNING_SECRET: "x".repeat(48) };
    const errors = (env: Record<string, string>) =>
      productionConfigIssues({ ...base, ...env }).filter((i) => i.level === "error").map((i) => i.message);
    expect(errors({}).join(" ")).toMatch(/No file storage.*DATABASE_URL is not set/);
    expect(errors({ DATABASE_URL: "file:dev.sqlite", STORAGE_DIR: "/data" })).toEqual(["DATABASE_URL must be a PostgreSQL URL."]);
    expect(errors({ DATABASE_URL: "postgresql://u@localhost:5432/x", STORAGE_DIR: "/data" })[0]).toMatch(/localhost/);
    expect(errors({ DATABASE_URL: "postgresql://u@db/x", S3_BUCKET: "b" })[0]).toMatch(/without S3_ACCESS_KEY_ID/);
  });

  it("warns when the Railway web service also runs the worker", () => {
    const issues = productionConfigIssues({ NODE_ENV: "production", RAILWAY_SERVICE_NAME: "web" });
    expect(issues.some((i) => i.message.includes("WORKER_ENABLED=false"))).toBe(true);
    expect(productionConfigIssues({ NODE_ENV: "production", RAILWAY_SERVICE_NAME: "worker" }).some((i) => i.message.includes("WORKER_ENABLED"))).toBe(false);
  });
});

describe("Cloudflare R2 client settings", () => {
  it("derives the R2 endpoint from the account id and keeps checksums R2-compatible", () => {
    const c = s3ClientConfig({ R2_ACCOUNT_ID: "abc123", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret" });
    expect(c.endpoint).toBe("https://abc123.r2.cloudflarestorage.com");
    expect(c.region).toBe("auto");
    expect(c.requestChecksumCalculation).toBe("WHEN_REQUIRED");
    expect(c.responseChecksumValidation).toBe("WHEN_REQUIRED");
    expect(c.credentials).toEqual({ accessKeyId: "id", secretAccessKey: "secret" });
  });

  it("lets an explicit S3_ENDPOINT win, and uses no static credentials when none are set", () => {
    const c = s3ClientConfig({ R2_ACCOUNT_ID: "abc", S3_ENDPOINT: "https://minio.local", S3_FORCE_PATH_STYLE: "true" });
    expect(c.endpoint).toBe("https://minio.local");
    expect(c.forcePathStyle).toBe(true);
    expect(c.credentials).toBeUndefined();
  });

  it("sends private, prefixed objects with the right key and content type", async () => {
    const sent: { name: string; input: Record<string, unknown> }[] = [];
    const client = { send: async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => { sent.push({ name: cmd.constructor.name, input: cmd.input }); return {}; } };
    const s3 = new S3Storage(client as never, "typetees-prod", "files/");
    await s3.put("shop/print/a.png", Buffer.from("x"), "image/png");
    await s3.delete("shop/print/a.png");
    expect(sent[0]).toMatchObject({ name: "PutObjectCommand", input: { Bucket: "typetees-prod", Key: "files/shop/print/a.png", ContentType: "image/png" } });
    expect(sent[0].input.ACL).toBeUndefined();
    expect(sent[1]).toMatchObject({ name: "DeleteObjectCommand", input: { Key: "files/shop/print/a.png" } });
    await expect(s3.put("../escape", Buffer.from("x"), "image/png")).rejects.toThrow(/Unsafe/);
  });
});

describe("health check", () => {
  it("is ok when the database answers and 503-worthy when it doesn't or hangs", async () => {
    const ok = await checkHealth({ $queryRaw: (async () => [1]) as never }, "s3");
    expect(ok).toMatchObject({ ok: true, database: "ok", storage: "s3" });
    const down = await checkHealth({ $queryRaw: (async () => { throw new Error("ECONNREFUSED"); }) as never }, "s3");
    expect(down).toMatchObject({ ok: false, database: "error" });
    const hung = await checkHealth({ $queryRaw: (() => new Promise(() => {})) as never }, "s3", 50);
    expect(hung.ok).toBe(false);
  });
});
