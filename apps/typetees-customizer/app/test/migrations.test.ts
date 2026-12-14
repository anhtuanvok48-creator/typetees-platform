// Migration safety for 20261212150000_studio_foundation: additive only, keeps
// existing rows, rolls back cleanly with down.sql, and matches schema.prisma.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { describe, expect, it } from "vitest";
import { migrationSql } from "./test-db";

const DIR = path.resolve(__dirname, "../../prisma/migrations");
const BASELINE = readFileSync(path.join(DIR, "20261211150000_postgres_baseline/migration.sql"), "utf8");
const STUDIO_DIR = path.join(DIR, "20261212150000_studio_foundation");
const UP = readFileSync(path.join(STUDIO_DIR, "migration.sql"), "utf8");
const DOWN = readFileSync(path.join(STUDIO_DIR, "down.sql"), "utf8");

/** Everything in the public schema that a migration can change. */
async function schemaOf(pg: PGlite) {
  const q = async (sql: string) => (await pg.query<Record<string, unknown>>(sql)).rows;
  return {
    columns: await q(`SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2`),
    indexes: await q(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`),
    constraints: await q(`SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2`),
    triggers: await q(`SELECT tgrelid::regclass::text AS tbl, tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY 1, 2`),
    functions: await q(`SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY 1`),
  };
}

const LEGACY = {
  template: `INSERT INTO "CustomizerTemplate" (id, shop, "productId", "productTitle", config, "updatedAt") VALUES ('tpl1', 's.myshopify.com', 'gid://shopify/Product/1', 'Tee', '{"dpi":150}', now())`,
  design: `INSERT INTO "Design" (id, shop, "templateId", "productId", document, "accessToken", status, "orderId", "lineItemId", "updatedAt") VALUES ('d1', 's.myshopify.com', 'tpl1', 'gid://shopify/Product/1', '{"version":1,"areas":{}}', 'tok', 'ordered', 'gid://shopify/Order/1', 'gid://shopify/LineItem/1', now())`,
  file: `INSERT INTO "StoredFile" (id, shop, kind, "storageKey", "mimeType", bytes, sha256, "designId") VALUES ('f1', 's.myshopify.com', 'print_png', 's/print_png/x.png', 'image/png', 10, 'abc', 'd1')`,
  job: `INSERT INTO "Job" (id, shop, type, "updatedAt") VALUES ('j1', 's.myshopify.com', 'render_design', now())`,
};

async function legacyRows(pg: PGlite) {
  const cols = {
    CustomizerTemplate: `id, shop, "productId", "productTitle", config, enabled`,
    Design: `id, shop, "templateId", document, status, "orderId", "lineItemId", "accessToken"`,
    StoredFile: `id, kind, "storageKey", sha256, "designId"`,
    Job: `id, type, status`,
  };
  const out: Record<string, unknown[]> = {};
  for (const [t, c] of Object.entries(cols)) out[t] = (await pg.query(`SELECT ${c} FROM "${t}" ORDER BY id`)).rows;
  return out;
}

describe("studio_foundation migration", () => {
  it("is additive: no drops, renames, type changes or data rewrites of existing objects", () => {
    const statements = UP.replace(/\$\$[\s\S]*?\$\$/g, "").replace(/--.*$/gm, "");
    expect(statements).not.toMatch(/\bDROP\b/i);
    expect(statements).not.toMatch(/\bTRUNCATE\b|\bDELETE\s+FROM\b|^\s*UPDATE\s+"/im);
    expect(statements).not.toMatch(/ALTER\s+COLUMN|RENAME/i);
    // Changes to existing tables are new nullable columns, new indexes and new FKs only.
    for (const m of statements.matchAll(/ALTER TABLE "(CustomizerTemplate|Design|StoredFile|Job|Session)"([\s\S]*?);/g)) {
      expect(m[2]).toMatch(/^\s*(ADD COLUMN\s+"\w+" (TEXT|JSONB|TIMESTAMP\(3\))(,\s*ADD COLUMN\s+"\w+" (TEXT|JSONB|TIMESTAMP\(3\)))*|ADD CONSTRAINT "\w+" FOREIGN KEY[\s\S]*)$/);
    }
  });

  it("keeps existing rows, then rolls back with down.sql to exactly the previous schema", async () => {
    const pg = await PGlite.create();
    try {
      await pg.exec(BASELINE);
      for (const sql of Object.values(LEGACY)) await pg.exec(sql);
      const baselineSchema = await schemaOf(pg);
      const before = await legacyRows(pg);

      await pg.exec(UP);
      expect(await legacyRows(pg)).toEqual(before);
      const d = (await pg.query<Record<string, unknown>>(`SELECT "templateSnapshotId", "orderManifest", "frozenAt" FROM "Design"`)).rows[0];
      expect(d).toEqual({ templateSnapshotId: null, orderManifest: null, frozenAt: null });
      const up = await schemaOf(pg);
      expect(up.triggers.length).toBe(12);
      expect(up.columns.filter((c) => c.table_name === "TemplateSnapshot").length).toBeGreaterThan(0);

      await pg.exec(DOWN);
      expect(await schemaOf(pg)).toEqual(baselineSchema);
      expect(await legacyRows(pg)).toEqual(before);

      // And forward again.
      await pg.exec(UP);
      expect(await schemaOf(pg)).toEqual(up);
    } finally {
      await pg.close();
    }
  });

  it("matches schema.prisma exactly (no drift between the migration and the Prisma models)", async () => {
    const pg = await PGlite.create();
    const server = new PGLiteSocketServer({ db: pg, host: "127.0.0.1", port: 0 });
    try {
      // Every migration (later ones included), as `prisma migrate deploy` applies them.
      for (const sql of migrationSql()) await pg.exec(sql);
      await server.start();
      const url = `postgresql://postgres:postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1`;
      const bin = path.resolve(__dirname, "../../node_modules/.bin/prisma");
      const schema = path.resolve(__dirname, "../../prisma/schema.prisma");
      // Exit code 0 = no difference, 2 = difference (execFile rejects).
      const { stdout } = await promisify(execFile)(bin, ["migrate", "diff", "--from-url", url, "--to-schema-datamodel", schema, "--exit-code"], { env: { ...process.env, DATABASE_URL: url } });
      expect(stdout).toMatch(/No difference|empty migration/i);
    } finally {
      await server.stop();
      await pg.close();
    }
  }, 60_000);
});
