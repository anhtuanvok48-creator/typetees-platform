import { h, json, setupHarness, SHOP } from "../../test/harness";
import { describe, expect, it } from "vitest";
import { handleCustomerRedact, handleDataRequest } from "../privacy.server";
import { checkPermissions } from "../permissions.server";
import { emailHash, encrypt } from "../../lib/crypto.server";

setupHarness();

async function publishedReview(email: string, order = 1) {
  const r = await h.client.review.create({
    data: { shopifyProductId: "gid://shopify/Product/500", shopifyOrderId: `gid://shopify/Order/${order}`, shopifyOrderLineItemId: `gid://shopify/LineItem/${order}`, customerNameDisplay: "Emily J.", rating: 5, content: "Love it" },
  });
  await h.client.reviewCustomer.create({ data: { reviewId: r.id, emailEncrypted: encrypt(email), emailHash: emailHash(email) } });
  await h.client.review.update({ where: { id: r.id }, data: { status: "PUBLISHED", publishedAt: new Date() } });
  return r;
}

describe("privacy webhooks (spec 9.2)", () => {
  it("data request lists the customer's reviews", async () => {
    const r = await publishedReview("emily@example.com");
    expect(await handleDataRequest(SHOP, { customer: { email: "Emily@Example.com" } })).toEqual([r.id]);
  });

  it("redact erases personal data, keeps the review, hides it and fixes the rating", async () => {
    const r = await publishedReview("emily@example.com");
    const other = await publishedReview("someone@example.com", 2);
    await h.client.reviewVerification.create({ data: { emailHash: emailHash("emily@example.com"), orderReference: "gid://shopify/Order/1", otpHash: "x", expiresAt: new Date() } });
    await handleCustomerRedact(SHOP, { customer: { email: "emily@example.com" }, orders_to_redact: [1] });

    const after = await h.client.review.findUniqueOrThrow({ where: { id: r.id }, include: { customer: true, auditLogs: true } });
    expect(after.status).toBe("HIDDEN");
    expect(after.customerNameDisplay).toBe("Verified Customer");
    expect(after.content).toBe("Love it");
    expect(after.customer).toMatchObject({ emailEncrypted: null, emailHash: null });
    expect(after.customer?.redactedAt).toBeInstanceOf(Date);
    expect(after.auditLogs.map((l) => [l.action, l.actorType, l.newStatus])).toEqual([["REDACT", "SYSTEM", "HIDDEN"]]);
    expect(await h.client.reviewVerification.count()).toBe(0);
    expect((await h.client.review.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("PUBLISHED");
    expect(await h.client.ratingSummary.findUniqueOrThrow({ where: { shopifyProductId: "gid://shopify/Product/500" } })).toMatchObject({ publishedReviewCount: 1 });
  });
});

describe("permission check (M1 acceptance)", () => {
  it("detects missing scopes and missing protected customer data", async () => {
    h.graphql.mockImplementation(async (q: string) =>
      q.includes("ReviewAppScopes")
        ? json({ data: { currentAppInstallation: { accessScopes: [{ handle: "read_orders" }, { handle: "write_app_proxy" }] } } })
        : json({ errors: [{ message: "This app is not approved to access the Order object." }] }),
    );
    const r = await checkPermissions(h.graphql);
    expect(r.missingRequired).toEqual(["read_customers", "read_products"]);
    expect(r.missingOptional).toEqual(["read_all_orders", "write_products"]);
    expect(r.protectedData).toBe("not_granted");
  });

  it("reports a thrown missing-scope error (customer field needs read_customers) instead of failing the page", async () => {
    h.graphql.mockImplementation(async (q: string) => {
      if (q.includes("ReviewAppScopes")) return json({ data: { currentAppInstallation: { accessScopes: [{ handle: "read_orders" }, { handle: "read_products" }, { handle: "write_app_proxy" }, { handle: "read_customers" }] } } });
      throw new Error("Access denied for customer field. Required access: `read_customers` access scope.");
    });
    const r = await checkPermissions(h.graphql);
    expect(r.missingRequired).toEqual([]);
    expect(r.protectedData).toBe("not_granted");
    expect(r.protectedDataDetail).toMatch(/read_customers/);
  });

  it("accepts write scopes as implying read, and confirms protected data with a real order", async () => {
    h.graphql.mockImplementation(async (q: string) =>
      q.includes("ReviewAppScopes")
        ? json({ data: { currentAppInstallation: { accessScopes: [{ handle: "write_orders" }, { handle: "read_products" }, { handle: "write_app_proxy" }, { handle: "read_customers" }] } } })
        : json({ data: { orders: { nodes: [{ id: "gid://shopify/Order/1", email: "a@b.co", customer: { firstName: "A" } }] } } }),
    );
    const r = await checkPermissions(h.graphql);
    expect(r.missingRequired).toEqual([]);
    expect(r.protectedData).toBe("granted");
  });
});
