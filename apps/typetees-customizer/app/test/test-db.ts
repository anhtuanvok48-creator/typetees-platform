import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

const MIGRATIONS = path.resolve(__dirname, "../../prisma/migrations");

/**
 * A throwaway SQLite database in the OS temp dir with every migration applied.
 * Never touches prisma/dev.sqlite.
 */
export async function createTestDb() {
  const dir = mkdtempSync(path.join(tmpdir(), "typetees-test-"));
  const client = new PrismaClient({ datasourceUrl: `file:${path.join(dir, "test.sqlite")}` });

  const migrations = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  for (const name of migrations) {
    const sql = readFileSync(path.join(MIGRATIONS, name, "migration.sql"), "utf8");
    for (const statement of sql.split(/;\s*(?:\n|$)/)) {
      const clean = statement.replace(/^\s*--.*$/gm, "").trim();
      if (clean) await client.$executeRawUnsafe(clean);
    }
  }

  return {
    client,
    async cleanup() {
      await client.$disconnect();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
