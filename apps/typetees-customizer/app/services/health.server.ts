// Health check used by Railway (deploy gate and restarts) and uptime monitors.
// Checks the database with a bounded query. Storage isn't probed on every
// check (each probe would be a billed bucket operation); a storage failure
// surfaces as job.failed logs instead.
import type { PrismaClient } from "@prisma/client";

export interface Health {
  ok: boolean;
  database: "ok" | "error";
  storage: string;
  uptimeSeconds: number;
  release?: string;
}

export async function checkHealth(db: Pick<PrismaClient, "$queryRaw">, storageName: string, timeoutMs = 3000): Promise<Health> {
  let database: Health["database"] = "ok";
  try {
    await Promise.race([
      db.$queryRaw`SELECT 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), timeoutMs).unref()),
    ]);
  } catch {
    database = "error";
  }
  return {
    ok: database === "ok",
    database,
    storage: storageName,
    uptimeSeconds: Math.round(process.uptime()),
    release: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7),
  };
}
