import { h, json, rawOrder, setupHarness, SHOP } from "../../test/harness";
import { describe, expect, it, vi } from "vitest";
import { receiveWebhook } from "../webhooks.server";
import { runOnce } from "../../worker.server";
import { emailHash } from "../../lib/crypto.server";
import { fetchOrderByName, toSnapshot } from "../shopify-orders.server";
import { ShopifyError } from "../shopify-admin.server";

setupHarness();

const ORDER = "gid://shopify/Order/1001";

function shopifyReturns(order: unknown) {
  h.graphql.mockImplementation(async (query: string) => {
    if (query.includes("ReviewOrderById")) return json({ data: { order } });
    if (query.includes("ReviewProductById")) return json({ data: { product: { id: "gid://shopify/Product/500", title: "Mood Mug", handle: "mood-mug", status: "ACTIVE", featuredMedia: null } } });
    return json({ data: {} });
  });
}

async function drain() {
  let n = 0;
  while (await runOnce()) n++;
  return n;
}

describe("order mapping from Shopify", () => {
  it("counts only successful fulfillments and sums refunds per line item", () => {
    const raw = rawOrder({}, [{ qty: 3, fulfilled: 2, refunded: 1 }]);
    raw.fulfillments.push({ status: "CANCELLED", fulfillmentLineItems: { pageInfo: { hasNextPage: false }, nodes: [{ quantity: 1, lineItem: { id: raw.lineItems.nodes[0].id } }] } });
    const s = toSnapshot(raw as never);
    expect(s.lineItems[0]).toMatchObject({ quantity: 3, fulfilledQuantity: 2, refundedQuantity: 1 });
    expect(s.customerFirstName).toBe("Emily");
  });
  it("an order without a customer record has no name (shown as Verified Customer); address is never read", () => {
    const s = toSnapshot(rawOrder({ customer: null }) as never);
    expect([s.customerFirstName, s.customerLastName]).toEqual([null, null]);
  });
  it("refuses a partial order (more line items than read) instead of guessing", () => {
    const raw = rawOrder();
    raw.lineItems.pageInfo.hasNextPage = true;
    expect(() => toSnapshot(raw as never)).toThrow(ShopifyError);
  });
  it("finds an order only by its exact name", async () => {
    h.graphql.mockImplementation(async () => json({ data: { orders: { nodes: [rawOrder({ name: "#10011" }), rawOrder()] } } }));
    expect((await fetchOrderByName(h.graphql, "1001"))?.name).toBe("#1001");
    expect(h.graphql.mock.calls[0][1]).toEqual({ variables: { query: 'name:"#1001"' } });
    h.graphql.mockImplementation(async () => json({ data: { orders: { nodes: [rawOrder({ name: "#10011" })] } } }));
    expect(await fetchOrderByName(h.graphql, "1001")).toBeNull();
    expect(await fetchOrderByName(h.graphql, "bad input!")).toBeNull();
  });
  it("reports missing protected customer data access as its own error kind", async () => {
    h.graphql.mockImplementation(async () => json({ errors: [{ message: "This app is not approved to access the Order object." }] }));
    await expect(fetchOrderByName(h.graphql, "1001")).rejects.toMatchObject({ kind: "protected_data" });
  });
});

describe("webhooks (spec 8.4)", () => {
  it("syncs an order from Shopify, storing only a keyed email hash", async () => {
    shopifyReturns(rawOrder({}, [{ product: 500 }, { product: 501, fulfilled: 0 }]));
    expect(await receiveWebhook({ webhookId: "w1", shop: SHOP, topic: "ORDERS_CREATE", payload: { id: 1001 } })).toBe("queued");
    expect(await drain()).toBe(1);

    const order = await h.client.order.findUniqueOrThrow({ where: { shopifyOrderId: ORDER }, include: { items: { orderBy: { shopifyOrderLineItemId: "asc" } } } });
    expect(order.emailHash).toBe(emailHash("emily.johnson@example.com"));
    expect(JSON.stringify(order)).not.toMatch(/emily|johnson/i);
    expect(order.items.map((i) => [i.shopifyProductId, i.eligibilityStatus])).toEqual([
      ["gid://shopify/Product/500", "ELIGIBLE"],
      ["gid://shopify/Product/501", "NOT_FULFILLED"],
    ]);
    expect((await h.client.webhookEvent.findUniqueOrThrow({ where: { webhookId: "w1" } })).status).toBe("PROCESSED");
  });

  it("is idempotent: a duplicate delivery is recorded once and changes nothing", async () => {
    shopifyReturns(rawOrder());
    await receiveWebhook({ webhookId: "w1", shop: SHOP, topic: "ORDERS_CREATE", payload: { id: 1001 } });
    expect(await receiveWebhook({ webhookId: "w1", shop: SHOP, topic: "ORDERS_CREATE", payload: { id: 1001 } })).toBe("duplicate");
    await drain();
    const before = await h.client.orderItem.findMany();
    // Different deliveries for the same order while a job is queued share one job.
    await receiveWebhook({ webhookId: "w2", shop: SHOP, topic: "ORDERS_UPDATED", payload: { id: 1001 } });
    await receiveWebhook({ webhookId: "w3", shop: SHOP, topic: "REFUNDS_CREATE", payload: { order_id: 1001 } });
    expect(await h.client.job.count({ where: { status: "queued" } })).toBe(1);
    await drain();
    expect(await h.client.webhookEvent.count()).toBe(3);
    expect(await h.client.order.count()).toBe(1);
    const after = await h.client.orderItem.findMany();
    expect(after.map((i) => [i.id, i.eligibilityStatus])).toEqual(before.map((i) => [i.id, i.eligibilityStatus]));
  });

  it("re-reads Shopify, so a refund or cancellation updates eligibility", async () => {
    shopifyReturns(rawOrder());
    await receiveWebhook({ webhookId: "w1", shop: SHOP, topic: "ORDERS_CREATE", payload: { id: 1001 } });
    await drain();
    shopifyReturns(rawOrder({ displayFinancialStatus: "PARTIALLY_REFUNDED" }, [{ refunded: 1 }]));
    await receiveWebhook({ webhookId: "w2", shop: SHOP, topic: "REFUNDS_CREATE", payload: { order_id: 1001 } });
    await drain();
    expect((await h.client.orderItem.findFirstOrThrow()).eligibilityStatus).toBe("FULLY_REFUNDED");
    shopifyReturns(rawOrder({ cancelledAt: "2026-12-03T00:00:00Z" }));
    await receiveWebhook({ webhookId: "w3", shop: SHOP, topic: "ORDERS_UPDATED", payload: { admin_graphql_api_id: ORDER } });
    await drain();
    expect((await h.client.orderItem.findFirstOrThrow()).eligibilityStatus).toBe("CANCELLED");
  });

  it("retries when Shopify is unavailable and never writes a guess", async () => {
    h.graphql.mockImplementation(async () => json({ errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }] }));
    await receiveWebhook({ webhookId: "w1", shop: SHOP, topic: "ORDERS_CREATE", payload: { id: 1001 } });
    await drain();
    const job = await h.client.job.findFirstOrThrow();
    expect(job.status).toBe("failed");
    expect(job.runAt.getTime()).toBeGreaterThan(Date.now());
    expect(await h.client.order.count()).toBe(0);
    expect((await h.client.webhookEvent.findFirstOrThrow()).status).toBe("RECEIVED");
    // Later, Shopify is back: the retry succeeds.
    shopifyReturns(rawOrder());
    expect(await runOnce(new Date(Date.now() + 60 * 60 * 1000))).toBe(true);
    expect(await h.client.order.count()).toBe(1);
  });

  it("stops at once and marks the delivery FAILED when a permission is missing", async () => {
    h.graphql.mockImplementation(async () => json({ errors: [{ message: "This app is not approved to access the Order object." }] }));
    await receiveWebhook({ webhookId: "w1", shop: SHOP, topic: "ORDERS_CREATE", payload: { id: 1001 } });
    await drain();
    expect((await h.client.job.findFirstOrThrow()).status).toBe("dead");
    const ev = await h.client.webhookEvent.findFirstOrThrow();
    expect(ev.status).toBe("FAILED");
    expect(ev.lastError).toMatch(/protected_data/);
  });

  it("a delivery for a shop without an installed session fails at once instead of retrying", async () => {
    const { adminGraphqlFor } = await import("../admin-client.server");
    vi.mocked(adminGraphqlFor).mockRejectedValueOnce(new ShopifyError("access_denied", "app is not installed on shop.myshopify.com"));
    await receiveWebhook({ webhookId: "w9", shop: "shop.myshopify.com", topic: "ORDERS_UPDATED", payload: { id: 1001 } });
    await drain();
    expect((await h.client.job.findFirstOrThrow()).status).toBe("dead");
    expect((await h.client.webhookEvent.findFirstOrThrow()).lastError).toMatch(/not installed/);
  });

  it("product create/update syncs; delete keeps the product row as DELETED", async () => {
    shopifyReturns(null);
    await receiveWebhook({ webhookId: "p1", shop: SHOP, topic: "PRODUCTS_UPDATE", payload: { id: 500 } });
    await drain();
    expect(await h.client.product.findUniqueOrThrow({ where: { shopifyProductId: "gid://shopify/Product/500" } })).toMatchObject({ title: "Mood Mug", productStatus: "ACTIVE" });
    expect(await receiveWebhook({ webhookId: "p2", shop: SHOP, topic: "PRODUCTS_DELETE", payload: { id: 500 } })).toBe("processed");
    expect(await h.client.product.findUniqueOrThrow({ where: { shopifyProductId: "gid://shopify/Product/500" } })).toMatchObject({ title: "Mood Mug", productStatus: "DELETED" });
  });

  it("ignores a payload without a usable id", async () => {
    expect(await receiveWebhook({ webhookId: "x", shop: SHOP, topic: "ORDERS_CREATE", payload: { id: "abc" } })).toBe("ignored");
    expect(await h.client.job.count()).toBe(0);
  });

  it("app/uninstalled removes the shop's sessions", async () => {
    await h.client.session.create({ data: { id: "offline_x", shop: SHOP, state: "", accessToken: "t" } });
    await receiveWebhook({ webhookId: "u1", shop: SHOP, topic: "APP_UNINSTALLED", payload: {} });
    expect(await h.client.session.count()).toBe(0);
  });
});

describe("job queue", () => {
  it("gives up after max attempts", async () => {
    h.graphql.mockImplementation(async () => {
      throw Object.assign(new Error("network"), {});
    });
    await receiveWebhook({ webhookId: "w1", shop: SHOP, topic: "ORDERS_CREATE", payload: { id: 1001 } });
    await h.client.job.updateMany({ data: { maxAttempts: 2 } });
    let t = Date.now();
    for (let i = 0; i < 3; i++) {
      await runOnce(new Date(t));
      t += 2 * 60 * 60 * 1000;
    }
    expect((await h.client.job.findFirstOrThrow()).status).toBe("dead");
    expect(vi.isMockFunction(h.graphql)).toBe(true);
  });
});
