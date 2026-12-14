// Migration safety for 20261214150000_studio_product_application (Milestone 6):
// additive only, keeps existing rows, enforces status/uniqueness/append-only in
// the database, and rolls back cleanly with down.sql.
import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";

const DIR = path.resolve(__dirname, "../../prisma/migrations");
const read = (name: string, file = "migration.sql") => readFileSync(path.join(DIR, name, file), "utf8");
const PRIOR = [read("20261211150000_postgres_baseline"), read("20261212150000_studio_foundation")];
const UP = read("20261214150000_studio_product_application");
const DOWN = read("20261214150000_studio_product_application", "down.sql");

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

const SEED = [
  `INSERT INTO "CustomizerTemplate" (id, shop, "productId", "productTitle", config, "updatedAt") VALUES ('tpl1', 's.myshopify.com', 'gid://shopify/Product/1', 'Mug', '{}', now())`,
  `INSERT INTO "Design" (id, shop, "templateId", "productId", document, "accessToken", status, "orderId", "lineItemId", "updatedAt") VALUES ('d1', 's.myshopify.com', 'tpl1', 'gid://shopify/Product/1', '{"version":1,"areas":{}}', 'tok', 'ordered', 'gid://shopify/Order/1', 'gid://shopify/LineItem/1', now())`,
  `INSERT INTO "StoredFile" (id, shop, kind, "storageKey", "mimeType", bytes, sha256) VALUES ('f1', 's.myshopify.com', 'studio_artwork', 'k1', 'image/png', 10, 'abc')`,
  `INSERT INTO "Artwork" (id, shop, key, title, "updatedAt") VALUES ('a1', 's.myshopify.com', 'mood', 'Mood', now())`,
];

async function rows(pg: PGlite) {
  const out: Record<string, unknown[]> = {};
  for (const t of ["CustomizerTemplate", "Design", "StoredFile", "Artwork"]) out[t] = (await pg.query(`SELECT * FROM "${t}" ORDER BY id`)).rows;
  return out;
}

const app = (id: string, extra = "") =>
  `INSERT INTO "ProductApplication" (id, shop, "artworkId", "productBaseKey", mode, status, "activeKey", "activeProductId", "updatedAt"${extra ? ", " + extra.split("|")[0] : ""}) VALUES ('${id}', 's.myshopify.com', 'a1', 'mug', 'created', 'draft', 'a1|mug', NULL, now()${extra ? ", " + extra.split("|")[1] : ""})`;

describe("studio_product_application migration", () => {
  it("is additive: only new tables, constraints and triggers", () => {
    const statements = UP.replace(/\$\$[\s\S]*?\$\$/g, "").replace(/--.*$/gm, "");
    expect(statements).not.toMatch(/\bDROP\b|\bTRUNCATE\b|\bDELETE\s+FROM\b|RENAME|ALTER\s+COLUMN/i);
    for (const m of statements.matchAll(/ALTER TABLE "(\w+)"/g)) expect(["ProductApplication", "ApplicationEvent"]).toContain(m[1]);
    for (const m of statements.matchAll(/CREATE (?:UNIQUE )?INDEX "\w+" ON "(\w+)"/g)) expect(["ProductApplication", "ApplicationEvent"]).toContain(m[1]);
  });

  it("keeps existing rows, enforces its rules, and rolls back to exactly the previous schema", async () => {
    const pg = await PGlite.create();
    try {
      for (const sql of PRIOR) await pg.exec(sql);
      for (const sql of SEED) await pg.exec(sql);
      const before = await schemaOf(pg);
      const data = await rows(pg);

      await pg.exec(UP);
      expect(await rows(pg)).toEqual(data);
      const up = await schemaOf(pg);

      // Status / mode validation.
      await expect(pg.exec(app("bad").replace("'draft'", "'weird'"))).rejects.toThrow(/status_check/);
      await expect(pg.exec(app("bad").replace("'created'", "'stolen'"))).rejects.toThrow(/mode_check/);
      // One live application per (shop, artwork, base); terminal rows free the key.
      await pg.exec(app("p1"));
      await expect(pg.exec(app("p2"))).rejects.toThrow(/activeKey/);
      await expect(pg.exec(`UPDATE "ProductApplication" SET status = 'detached' WHERE id = 'p1'`)).rejects.toThrow(/active_keys_check/);
      await pg.exec(`UPDATE "ProductApplication" SET status = 'detached', "activeKey" = NULL WHERE id = 'p1'`);
      await pg.exec(app("p2"));
      // One live application per Shopify product.
      await pg.exec(`UPDATE "ProductApplication" SET "activeProductId" = 'gid://shopify/Product/9' WHERE id = 'p2'`);
      await pg.exec(`INSERT INTO "Artwork" (id, shop, key, title, "updatedAt") VALUES ('a2', 's.myshopify.com', 'other', 'Other', now())`);
      await expect(
        pg.exec(`INSERT INTO "ProductApplication" (id, shop, "artworkId", "productBaseKey", mode, "activeKey", "activeProductId", "updatedAt") VALUES ('p3', 's.myshopify.com', 'a2', 'mug', 'adopted', 'a2|mug', 'gid://shopify/Product/9', now())`),
      ).rejects.toThrow(/activeProductId/);
      // Referenced rows can't disappear under an application.
      await expect(pg.exec(`DELETE FROM "Artwork" WHERE id = 'a1'`)).rejects.toThrow(/foreign key/);
      // Applications are never deleted; events are append-only.
      await expect(pg.exec(`DELETE FROM "ProductApplication" WHERE id = 'p1'`)).rejects.toThrow(/cannot be deleted/);
      await pg.exec(`INSERT INTO "ApplicationEvent" (id, shop, "applicationId", action, result) VALUES ('e1', 's.myshopify.com', 'p2', 'prepared', 'ok')`);
      await expect(pg.exec(`INSERT INTO "ApplicationEvent" (id, shop, "applicationId", action, result) VALUES ('e2', 's.myshopify.com', 'p2', 'x', 'maybe')`)).rejects.toThrow(/result_check/);
      await expect(pg.exec(`UPDATE "ApplicationEvent" SET action = 'applied' WHERE id = 'e1'`)).rejects.toThrow(/append-only/);
      await expect(pg.exec(`DELETE FROM "ApplicationEvent" WHERE id = 'e1'`)).rejects.toThrow(/append-only/);
      // ...except the shop purge.
      await pg.exec(`BEGIN; SELECT set_config('typetees.studio_purge', 'on', true); DELETE FROM "ApplicationEvent"; DELETE FROM "ProductApplication"; COMMIT;`);
      expect((await pg.query(`SELECT count(*)::int AS n FROM "ProductApplication"`)).rows[0]).toEqual({ n: 0 });

      await pg.exec(DOWN);
      expect(await schemaOf(pg)).toEqual(before);
      expect(await rows(pg)).toEqual({ ...data, Artwork: [...data.Artwork, ...(await rows(pg)).Artwork.filter((a) => (a as { id: string }).id === "a2")] });

      await pg.exec(UP);
      expect(await schemaOf(pg)).toEqual(up);
    } finally {
      await pg.close();
    }
  });
});
