import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaClient } from "@prisma/client";

const MIGRATIONS = path.resolve(__dirname, "../../prisma/migrations");

/** Every migration's SQL, in order, exactly as `prisma migrate deploy` would apply it. */
export function migrationSql(): string[] {
  return readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .map((name) => readFileSync(path.join(MIGRATIONS, name, "migration.sql"), "utf8"));
}

/**
 * A throwaway in-memory PostgreSQL (PGlite) with every migration applied,
 * served on a random local port so the real Prisma engine talks to real
 * Postgres. Never touches a development or production database.
 */
export async function createTestDb() {
  const pg = await PGlite.create();
  for (const sql of migrationSql()) await pg.exec(sql);

  const server = new PGLiteSocketServer({ db: pg, host: "127.0.0.1", port: 0 });
  await server.start();
  const address = server.getServerConn();
  // PGlite is single-connection: keep Prisma's pool at one.
  const url = `postgresql://postgres:postgres@${address}/postgres?sslmode=disable&connection_limit=1&pool_timeout=30`;
  const client = new PrismaClient({ datasourceUrl: url });

  return {
    client,
    url,
    async cleanup() {
      await client.$disconnect();
      await server.stop();
      await pg.close();
    },
  };
}
