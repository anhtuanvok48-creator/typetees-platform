/**
 * One-time copy of the pre-Postgres SQLite database (prisma/dev.sqlite) into
 * the PostgreSQL database in DATABASE_URL. Used to carry the development
 * store's data (app session, templates, designs, files, jobs) over to Postgres.
 *
 *   npm run db:import-sqlite                    # prisma/dev.sqlite
 *   npm run db:import-sqlite -- --from path/to/db.sqlite
 *
 * Safe to rerun: rows that already exist (same id) are skipped. The target must
 * already have the schema (`npx prisma migrate deploy`). The SQLite file is only read.
 * Refuses to write to a database whose URL isn't local unless --allow-remote is passed.
 */
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { PrismaClient } from "@prisma/client";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};

type Row = Record<string, unknown>;

// SQLite (as Prisma wrote it) stores DateTime as epoch milliseconds and Boolean as 0/1.
const date = (v: unknown) => (v === null || v === undefined ? null : new Date(typeof v === "string" && !/^\d+$/.test(v) ? v : Number(v)));
const bool = (v: unknown) => (v === null || v === undefined ? null : Boolean(Number(v)));
const big = (v: unknown) => (v === null || v === undefined ? null : BigInt(v as number | string));

export function convertRow(table: string, row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) out[k] = typeof v === "bigint" && !(table === "Session" && k === "userId") ? Number(v) : v;
  const dates: Record<string, string[]> = {
    Session: ["expires", "refreshTokenExpires"],
    CustomizerTemplate: ["createdAt", "updatedAt"],
    Design: ["orderedAt", "createdAt", "updatedAt"],
    StoredFile: ["createdAt"],
    Job: ["runAt", "lockedAt", "createdAt", "updatedAt"],
  };
  const bools: Record<string, string[]> = {
    Session: ["isOnline", "accountOwner", "collaborator", "emailVerified"],
    CustomizerTemplate: ["enabled"],
  };
  for (const k of dates[table] ?? []) if (k in out) out[k] = date(out[k]);
  for (const k of bools[table] ?? []) if (k in out) out[k] = bool(out[k]);
  if (table === "Session" && "userId" in out) out.userId = big(out.userId);
  return out;
}

// Parents before children, so foreign keys hold.
const TABLES = ["Session", "CustomizerTemplate", "Design", "StoredFile", "Job"] as const;
const MODEL: Record<(typeof TABLES)[number], string> = {
  Session: "session",
  CustomizerTemplate: "customizerTemplate",
  Design: "design",
  StoredFile: "storedFile",
  Job: "job",
};

async function main() {
  const from = arg("from") ?? "prisma/dev.sqlite";
  if (!existsSync(from)) throw new Error(`No SQLite database at ${from}`);
  const url = process.env.DATABASE_URL ?? "";
  if (!url.startsWith("postgres")) throw new Error("Set DATABASE_URL to the target PostgreSQL database.");
  const host = new URL(url).hostname;
  if (!["localhost", "127.0.0.1", "::1"].includes(host) && !process.argv.includes("--allow-remote")) {
    throw new Error(`Refusing to write to ${host}. Pass --allow-remote to import into a non-local database.`);
  }

  const prisma = new PrismaClient();
  try {
    for (const r of await importSqlite(from, prisma)) {
      console.log(`${r.table}: ${r.read} rows read, ${r.inserted} inserted, ${r.read - r.inserted} already present.`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

export async function importSqlite(from: string, prisma: PrismaClient) {
  const sqlite = new DatabaseSync(from, { readOnly: true });
  const results: { table: string; read: number; inserted: number }[] = [];
  try {
    for (const table of TABLES) {
      const exists = sqlite.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(table);
      if (!exists) continue;
      // Read integers as BigInt so Session.userId keeps full precision; convertRow narrows the rest.
      const stmt = sqlite.prepare(`SELECT * FROM "${table}"`);
      stmt.setReadBigInts(true);
      const rows = (stmt.all() as Row[]).map((r) => convertRow(table, r));
      const delegate = (prisma as unknown as Record<string, { createMany: (a: { data: Row[]; skipDuplicates: boolean }) => Promise<{ count: number }> }>)[MODEL[table]];
      let inserted = 0;
      for (let i = 0; i < rows.length; i += 500) {
        inserted += (await delegate.createMany({ data: rows.slice(i, i + 500), skipDuplicates: true })).count;
      }
      results.push({ table, read: rows.length, inserted });
    }
  } finally {
    sqlite.close();
  }
  return results;
}

if (process.argv[1]?.includes("sqlite-to-postgres")) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
