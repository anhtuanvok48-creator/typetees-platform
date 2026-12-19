import { describe, expect, it } from "vitest";
import { lineItemEligibility, productEligibility, type LineItemSnapshot, type OrderSnapshot } from "../eligibility";

function item(over: Partial<LineItemSnapshot> = {}): LineItemSnapshot {
  return { id: "gid://shopify/LineItem/1", productId: "gid://shopify/Product/A", title: "A", imageUrl: null, quantity: 1, fulfilledQuantity: 1, refundedQuantity: 0, ...over };
}
function order(over: Partial<OrderSnapshot> = {}, items: LineItemSnapshot[] = [item()]): OrderSnapshot {
  return { id: "gid://shopify/Order/1", name: "#1001", email: "e@x.io", financialStatus: "PAID", cancelledAt: null, processedAt: null, customerFirstName: "E", customerLastName: "J", lineItems: items, ...over };
}

describe("line item eligibility (spec 2.1)", () => {
  it("paid, fulfilled, not refunded, not cancelled -> eligible", () => {
    expect(lineItemEligibility(order(), item())).toBe("ELIGIBLE");
  });
  it.each(["PENDING", "AUTHORIZED", "PARTIALLY_PAID", "VOIDED", "EXPIRED", "UNKNOWN"])("financial status %s -> NOT_PAID", (fs) => {
    expect(lineItemEligibility(order({ financialStatus: fs }), item())).toBe("NOT_PAID");
  });
  it("partially refunded order stays eligible (spec 2.1)", () => {
    expect(lineItemEligibility(order({ financialStatus: "PARTIALLY_REFUNDED" }), item({ quantity: 2, refundedQuantity: 1 }))).toBe("ELIGIBLE");
  });
  it("whole order refunded -> not eligible (fail closed)", () => {
    expect(lineItemEligibility(order({ financialStatus: "REFUNDED" }), item())).toBe("FULLY_REFUNDED");
  });
  it("cancelled wins over everything", () => {
    expect(lineItemEligibility(order({ cancelledAt: "2026-12-02T00:00:00Z" }), item())).toBe("CANCELLED");
  });
  it("fully refunded line item -> FULLY_REFUNDED", () => {
    expect(lineItemEligibility(order({ financialStatus: "PARTIALLY_REFUNDED" }), item({ quantity: 2, refundedQuantity: 2 }))).toBe("FULLY_REFUNDED");
  });
  it("unfulfilled -> NOT_FULFILLED", () => {
    expect(lineItemEligibility(order(), item({ fulfilledQuantity: 0 }))).toBe("NOT_FULFILLED");
  });
  it("deleted product -> NO_PRODUCT", () => {
    expect(lineItemEligibility(order(), item({ productId: null }))).toBe("NO_PRODUCT");
  });
});

describe("product eligibility and uniqueness unit (spec 2.2)", () => {
  it("order with products A and B -> two reviewable products", () => {
    const r = productEligibility(order({}, [item(), item({ id: "gid://shopify/LineItem/2", productId: "gid://shopify/Product/B", title: "B" })]));
    expect(r.map((p) => [p.productId, p.status])).toEqual([
      ["gid://shopify/Product/A", "ELIGIBLE"],
      ["gid://shopify/Product/B", "ELIGIBLE"],
    ]);
  });
  it("product A with quantity 2 -> one review", () => {
    expect(productEligibility(order({}, [item({ quantity: 2, fulfilledQuantity: 2 })]))).toHaveLength(1);
  });
  it("same product on two line items (variants) -> one entry, anchored to the eligible line", () => {
    const r = productEligibility(
      order({}, [item({ id: "gid://shopify/LineItem/1", fulfilledQuantity: 0 }), item({ id: "gid://shopify/LineItem/2" })]),
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ status: "ELIGIBLE", lineItemId: "gid://shopify/LineItem/2" });
  });
  it("product refunded across all its line items -> FULLY_REFUNDED (C6)", () => {
    const r = productEligibility(
      order({ financialStatus: "PARTIALLY_REFUNDED" }, [
        item({ id: "gid://shopify/LineItem/1", refundedQuantity: 1 }),
        item({ id: "gid://shopify/LineItem/2", refundedQuantity: 1 }),
        item({ id: "gid://shopify/LineItem/3", productId: "gid://shopify/Product/B" }),
      ]),
    );
    expect(r.find((p) => p.productId.endsWith("/A"))?.status).toBe("FULLY_REFUNDED");
    expect(r.find((p) => p.productId.endsWith("/B"))?.status).toBe("ELIGIBLE");
  });
  it("partially fulfilled order: only fulfilled products are reviewable", () => {
    const r = productEligibility(order({}, [item(), item({ id: "gid://shopify/LineItem/2", productId: "gid://shopify/Product/B", fulfilledQuantity: 0 })]));
    expect(r.map((p) => p.status)).toEqual(["ELIGIBLE", "NOT_FULFILLED"]);
  });
  it("deleted products are not offered", () => {
    expect(productEligibility(order({}, [item({ productId: null })]))).toEqual([]);
  });
});
