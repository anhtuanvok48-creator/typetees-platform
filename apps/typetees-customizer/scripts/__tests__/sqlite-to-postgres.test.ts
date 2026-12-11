import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb } from "../../app/test/test-db";
import { importSqlite } from "../sqlite-to-postgres";

// Builds a SQLite database from the archived (pre-Postgres) migrations, the way
// the development database looked, and imports it into a fresh Postgres.
const ARCHIVE = path.resolve(__dirname, "../../prisma/sqlite-archive/migrations");
let dir: string;
let sqlitePath: string;
let db: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "tt-sqlite-"));
  sqlitePath = path.join(dir, "dev.sqlite");
  const sqlite = new DatabaseSync(sqlitePath);
  for (const name of readdirSync(ARCHIVE).filter((n) => !n.endsWith(".toml")).sort()) {
    sqlite.exec(readFileSync(path.join(ARCHIVE, name, "migration.sql"), "utf8"));
  }
  const t = 1796997261085;
  sqlite.prepare(`INSERT INTO "Session" (id, shop, state, isOnline, scope, expires, accessToken, userId, accountOwner, refreshToken) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .run("offline_demo.myshopify.com", "demo.myshopify.com", "", 0, "write_products", t, "shpat_test", 9007199254740993n, 0, "refresh");
  sqlite.prepare(`INSERT INTO "CustomizerTemplate" (id, shop, productId, productTitle, productHandle, enabled, config, createdAt, updatedAt) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run("tpl1", "demo.myshopify.com", "gid://shopify/Product/42", "Classic Tee", "classic-tee", 1, "{}", t, t);
  sqlite.prepare(`INSERT INTO "Design" (id, shop, templateId, productId, document, summary, accessToken, status, orderId, orderedAt, createdAt, updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run("design1", "demo.myshopify.com", "tpl1", "gid://shopify/Product/42", '{"version":1,"areas":{}}', "Front", "tok", "ordered", "gid://shopify/Order/1", t, t, t);
  sqlite.prepare(`INSERT INTO "StoredFile" (id, shop, kind, storageKey, mimeType, bytes, width, height, sha256, area, designId, createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run("file1", "demo.myshopify.com", "print_png", "demo/print/x.png", "image/png", 100, 10, 10, "abc", "front", "design1", t);
  sqlite.close();
  db = await createTestDb();
});

afterAll(async () => {
  await db.cleanup();
  rmSync(dir, { recursive: true, force: true });
});

describe("SQLite → PostgreSQL import", () => {
  it("copies every table with dates, booleans and big integers converted, and is safe to rerun", async () => {
    const first = await importSqlite(sqlitePath, db.client);
    expect(first.map((r) => [r.table, r.inserted])).toEqual([
      ["Session", 1],
      ["CustomizerTemplate", 1],
      ["Design", 1],
      ["StoredFile", 1],
      ["Job", 0],
    ]);
    const session = await db.client.session.findUniqueOrThrow({ where: { id: "offline_demo.myshopify.com" } });
    expect(session.isOnline).toBe(false);
    expect(session.userId).toBe(9007199254740993n);
    expect(session.expires?.getTime()).toBe(1796997261085);
    const design = await db.client.design.findUniqueOrThrow({ where: { id: "design1" }, include: { files: true, template: true } });
    expect(design.orderedAt?.toISOString()).toBe(new Date(1796997261085).toISOString());
    expect(design.template.enabled).toBe(true);
    expect(design.files.map((f) => f.storageKey)).toEqual(["demo/print/x.png"]);

    const again = await importSqlite(sqlitePath, db.client);
    expect(again.every((r) => r.inserted === 0)).toBe(true);
  });
});
