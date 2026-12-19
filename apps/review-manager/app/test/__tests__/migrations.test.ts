import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createTestDb } from "../test-db";

const ROOT = path.resolve(__dirname, "../../..");

describe("migrations (spec 7.2: versioned, recoverable)", () => {
  it("the migrations produce exactly the Prisma schema (no drift)", async () => {
    const db = await createTestDb();
    try {
      // Exit code 0 = no difference, 2 = difference.
      // Async: the in-process PGlite server must keep answering while Prisma runs.
      const { stdout } = await promisify(execFile)(
        path.join(ROOT, "node_modules/.bin/prisma"),
        ["migrate", "diff", "--from-url", db.url.replace("&connection_limit=1&pool_timeout=30", ""), "--to-schema-datamodel", "prisma/schema.prisma", "--exit-code"],
        { cwd: ROOT, encoding: "utf8" },
      );
      expect(stdout).toMatch(/No difference detected|empty migration/i);
    } finally {
      await db.cleanup();
    }
  });

  it("every migration has a down.sql", () => {
    const dir = path.join(ROOT, "prisma/migrations");
    for (const d of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory())) {
      expect(readFileSync(path.join(dir, d.name, "down.sql"), "utf8")).toMatch(/DROP|ALTER|DELETE/);
    }
  });

  it("the down.sql files, newest first, fully reverse every migration", async () => {
    const db = await createTestDb();
    try {
      await db.pg.exec(`CREATE TABLE "_prisma_migrations" ("migration_name" text)`);
      const dir = path.join(ROOT, "prisma/migrations");
      const names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort().reverse();
      for (const name of names) await db.pg.exec(readFileSync(path.join(dir, name, "down.sql"), "utf8"));
      const left = await db.pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`);
      expect(left.rows[0].n).toBe(0);
    } finally {
      await db.cleanup();
    }
  });
});
