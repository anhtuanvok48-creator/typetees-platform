import { h, json, rawOrder, setupHarness } from "../../test/harness";
import { describe, expect, it } from "vitest";

setupHarness();

describe("admin order read check (live acceptance aid)", () => {
  it("shows mapping and eligibility without the email address", async () => {
    const { checkOrder } = await import("../order-check.server");
    h.graphql.mockImplementation(async () => json({ data: { orders: { nodes: [rawOrder({}, [{ product: 500 }, { product: 501, fulfilled: 0 }])] } } }));
    const r = await checkOrder(h.graphql, "1001");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.order).toMatchObject({ name: "#1001", emailReturned: true, nameReturned: true, publicName: "Emily J." });
    expect(r.order.products.map((p) => p.status)).toEqual(["ELIGIBLE", "NOT_FULFILLED"]);
    expect(JSON.stringify(r)).not.toMatch(/example\.com|Johnson/i);
    expect(await h.client.order.count()).toBe(0);
  });
  it("reports a permission problem by kind", async () => {
    const { checkOrder } = await import("../order-check.server");
    h.graphql.mockImplementation(async () => json({ errors: [{ message: "This app is not approved to access the Order object." }] }));
    expect(await checkOrder(h.graphql, "1001")).toEqual({ ok: false, error: "protected_data: Shopify GraphQL error" });
  });
});
