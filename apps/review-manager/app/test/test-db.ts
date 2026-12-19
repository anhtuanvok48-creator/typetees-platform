import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";

const MIGRATIONS = path.resolve(__dirname, "../../prisma/migrations");

/** Every migration's SQL, in order, exactly as `prisma migrate deploy` applies it. */
export function migrationSql(): string[] {
  return readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .map((name) => readFileSync(path.join(MIGRATIONS, name, "migration.sql"), "utf8"));
}

/** Throwaway in-memory PostgreSQL (PGlite) with every migration applied. Never a real database. */
export async function createTestDb() {
  const pg = await PGlite.create();
  for (const sql of migrationSql()) await pg.exec(sql);
  const server = new PGLiteSocketServer({ db: pg, host: "127.0.0.1", port: 0 });
  await server.start();
  const url = `postgresql://postgres:postgres@${server.getServerConn()}/postgres?sslmode=disable&connection_limit=1&pool_timeout=30`;
  const client = new PrismaClient({ datasourceUrl: url });
  return {
    client,
    url,
    pg,
    async cleanup() {
      await client.$disconnect();
      await server.stop();
      await pg.close();
    },
  };
}
