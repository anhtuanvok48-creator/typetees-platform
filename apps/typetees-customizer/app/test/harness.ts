// Shared integration-test harness: throwaway PostgreSQL (PGlite) + local storage in a temp
// dir, and mocked Shopify auth. Call setupHarness() at the top of a test file
// after the vi.mock() calls below are hoisted by importing this module first.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createTestDb } from "./test-db";
import { LocalDiskStorage, setStorage } from "../services/storage.server";
import { resetRateLimits } from "../services/rate-limit.server";

export const SHOP = "demo.myshopify.com";

export const h = {
  client: null as unknown as PrismaClient,
  proxy: { shop: "demo.myshopify.com" as string | null },
  graphql: null as unknown as ReturnType<typeof vi.fn>,
  webhook: null as unknown as ReturnType<typeof vi.fn>,
};

vi.mock("../db.server", () => ({
  get default() {
    return h.client;
  },
}));

vi.mock("../shopify.server", () => ({
  authenticate: {
    public: {
      appProxy: vi.fn(async () => ({ session: h.proxy.shop ? { shop: h.proxy.shop } : undefined })),
    },
    admin: vi.fn(async () => ({ session: { shop: "demo.myshopify.com" }, admin: { graphql: h.graphql } })),
    webhook: vi.fn((...args: unknown[]) => (h.webhook as unknown as (...a: unknown[]) => unknown)(...args)),
  },
  unauthenticated: { admin: vi.fn(async () => ({ admin: { graphql: h.graphql } })) },
}));

export function setupHarness() {
  let cleanupDb: () => Promise<void>;
  const dir = mkdtempSync(path.join(tmpdir(), "tt-files-"));
  process.env.FILE_SIGNING_SECRET = "test-secret";
  process.env.SHOPIFY_APP_URL = "https://app.test";

  beforeAll(async () => {
    const db = await createTestDb();
    h.client = db.client;
    cleanupDb = db.cleanup;
    setStorage(new LocalDiskStorage(dir));
  });
  afterAll(async () => {
    await cleanupDb();
    setStorage(null);
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    resetRateLimits();
    h.proxy.shop = SHOP;
    h.graphql = vi.fn(async () => new Response(JSON.stringify({ data: { metafieldsSet: { userErrors: [] }, metafieldsDelete: { userErrors: [] }, tagsAdd: { userErrors: [] }, tagsRemove: { userErrors: [] } } })));
    h.webhook = vi.fn();
    // Studio rows reference stored files (RESTRICT) and may be locked, so they
    // are purged first, the way shop/redact does it.
    await h.client.$transaction([
      h.client.$executeRaw`SELECT set_config('typetees.studio_purge', 'on', true)`,
      h.client.applicationEvent.deleteMany(),
      h.client.productApplication.deleteMany(),
      h.client.generatedMockup.deleteMany(),
      h.client.customizerTemplate.updateMany({ data: { artworkVersionId: null } }),
      h.client.artwork.deleteMany(),
      h.client.mockupTemplate.deleteMany(),
      h.client.customizationProfile.deleteMany(),
      h.client.productBase.deleteMany(),
    ]);
    for (const t of ["job", "storedFile", "design", "customizerTemplate", "templateSnapshot"] as const) {
      await (h.client[t] as unknown as { deleteMany: () => Promise<unknown> }).deleteMany();
    }
  });
  return { dir };
}

export async function pngBytes(w = 1200, h2 = 1200, color = { r: 10, g: 122, b: 62, alpha: 1 }) {
  return sharp({ create: { width: w, height: h2, channels: 4, background: color } }).png().toBuffer();
}

export function proxyRequest(pathname: string, init: RequestInit & { customerId?: string } = {}) {
  const url = new URL(`https://app.test${pathname}`);
  url.searchParams.set("shop", SHOP);
  if (init.customerId) url.searchParams.set("logged_in_customer_id", init.customerId);
  return new Request(url, init);
}

export const routeArgs = (request: Request, params: Record<string, string> = {}) =>
  ({ request, params, context: {} }) as never;
