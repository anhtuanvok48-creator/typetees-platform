// Integration-test harness: throwaway PostgreSQL (PGlite) and a fake Shopify Admin API.
// Import this module first in a test file so the vi.mock calls are hoisted before app code loads.
import { afterAll, beforeAll, beforeEach, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createTestDb } from "./test-db";
import type { AdminGraphql } from "../services/shopify-admin.server";

export const SHOP = "typetees-development.myshopify.com";

process.env.EMAIL_HASH_SECRET = "11".repeat(32);
process.env.DATA_ENCRYPTION_KEY = "22".repeat(32);

export const h = {
  client: null as unknown as PrismaClient,
  graphql: null as unknown as AdminGraphql & ReturnType<typeof vi.fn>,
};

vi.mock("../db.server", () => ({
  get default() {
    return h.client;
  },
}));

vi.mock("../services/admin-client.server", () => ({
  adminGraphqlFor: vi.fn(async () => h.graphql),
}));

const TABLES = ["review_audit_logs", "review_customers", "reviews", "review_verifications", "rating_summaries", "order_items", "orders", "products", "app_settings", "webhook_events", "jobs", "Session"];

export function setupHarness() {
  let cleanup: () => Promise<void>;
  beforeAll(async () => {
    const db = await createTestDb();
    h.client = db.client;
    cleanup = db.cleanup;
  });
  afterAll(async () => cleanup());
  beforeEach(async () => {
    // Test-only wipe: the no-delete / append-only triggers are bypassed with session_replication_role.
    await h.client.$transaction([
      h.client.$executeRawUnsafe(`SET LOCAL session_replication_role = replica`),
      h.client.$executeRawUnsafe(`TRUNCATE ${TABLES.map((t) => `"${t}"`).join(", ")}`),
    ]);
    h.graphql = vi.fn(async () => json({ data: {} })) as never;
  });
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** A Shopify Admin GraphQL order as the API returns it (only the fields the app asks for). */
export function rawOrder(over: Partial<Record<string, unknown>> = {}, items: Array<Partial<{ id: number; product: number | null; qty: number; fulfilled: number; refunded: number; name: string }>> = [{}]) {
  const lineItems = items.map((it, i) => ({
    id: `gid://shopify/LineItem/${it.id ?? 9000 + i}`,
    name: it.name ?? `Product ${i + 1}`,
    quantity: it.qty ?? 1,
    product: it.product === null ? null : { id: `gid://shopify/Product/${it.product ?? 500 + i}` },
    image: null,
  }));
  return {
    id: "gid://shopify/Order/1001",
    name: "#1001",
    email: "Emily.Johnson@Example.com",
    displayFinancialStatus: "PAID",
    cancelledAt: null,
    processedAt: "2026-12-01T10:00:00Z",
    customer: { firstName: "Emily", lastName: "Johnson" },
    billingAddress: null,
    lineItems: { pageInfo: { hasNextPage: false }, nodes: lineItems },
    fulfillments: [
      {
        status: "SUCCESS",
        fulfillmentLineItems: {
          pageInfo: { hasNextPage: false },
          nodes: items.map((it, i) => ({ quantity: it.fulfilled ?? it.qty ?? 1, lineItem: { id: lineItems[i].id } })).filter((n) => n.quantity > 0),
        },
      },
    ],
    refunds: items.some((it) => it.refunded)
      ? [
          {
            refundLineItems: {
              pageInfo: { hasNextPage: false },
              nodes: items.map((it, i) => ({ quantity: it.refunded ?? 0, lineItem: { id: lineItems[i].id } })).filter((n) => n.quantity > 0),
            },
          },
        ]
      : [],
    ...over,
  };
}
