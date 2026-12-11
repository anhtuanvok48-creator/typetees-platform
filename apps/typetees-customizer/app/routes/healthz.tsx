import prisma from "../db.server";
import { checkHealth } from "../services/health.server";
import { storage } from "../services/storage.server";

// GET /healthz: 200 when the app can reach its database, else 503. No secrets
// or shop data in the response.
export const loader = async () => {
  const health = await checkHealth(prisma, storage().name);
  return Response.json(health, {
    status: health.ok ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
};
