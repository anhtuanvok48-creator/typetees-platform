// Real Shopify library: app proxy signature checks on the storefront API (spec 9.1).
import { vi } from "vitest";
vi.hoisted(() => {
  process.env.SHOPIFY_API_KEY = "test-key";
  process.env.SHOPIFY_API_SECRET = "test-secret-for-hmac";
  process.env.SHOPIFY_APP_URL = "https://reviews.test";
  process.env.SCOPES = "read_customers,read_orders,read_products,write_app_proxy";
});
import { h, json, rawOrder, setupHarness, SHOP } from "../../test/harness";
import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";

setupHarness();

function signedUrl(path: string, secret = "test-secret-for-hmac", extra: Record<string, string> = {}) {
  const params: Record<string, string> = { shop: SHOP, logged_in_customer_id: "", path_prefix: "/apps/reviews", timestamp: String(Math.floor(Date.now() / 1000)), ...extra };
  const message = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("");
  const signature = createHmac("sha256", secret).update(message).digest("hex");
  return `https://reviews.test${path}?${new URLSearchParams({ ...params, signature })}`;
}

const post = (url: string, body: unknown, contentType = "application/json") =>
  new Request(url, { method: "POST", headers: { "Content-Type": contentType }, body: typeof body === "string" ? body : JSON.stringify(body) });

async function call(mod: string, req: Request) {
  const { action } = await import(`../${mod}`);
  try {
    return (await action({ request: req, params: {}, context: {} } as never)) as Response;
  } catch (thrown) {
    if (thrown instanceof Response) return thrown;
    throw thrown;
  }
}

beforeEach(async () => {
  await h.client.session.create({ data: { id: `offline_${SHOP}`, shop: SHOP, state: "", isOnline: false, accessToken: "shpat_test", scope: process.env.SCOPES } });
  h.graphql.mockImplementation(async () => json({ data: { orders: { nodes: [rawOrder()] } } }));
});

describe("storefront API through the app proxy", () => {
  it("accepts a signed request", async () => {
    const res = await call("proxy.api.verify.start", post(signedUrl("/proxy/api/verify/start"), { orderNumber: "1001", email: "someone@else.com" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses an unsigned request, a wrong signature and a changed parameter", async () => {
    expect((await call("proxy.api.verify.start", post("https://reviews.test/proxy/api/verify/start?shop=" + SHOP, { orderNumber: "1001", email: "a@b.co" }))).status).toBe(400);
    expect((await call("proxy.api.verify.start", post(signedUrl("/proxy/api/verify/start", "attacker"), { orderNumber: "1001", email: "a@b.co" }))).status).toBe(400);
    const tampered = signedUrl("/proxy/api/verify/start").replace(encodeURIComponent(SHOP), "evil.myshopify.com");
    expect((await call("proxy.api.verify.start", post(tampered, { orderNumber: "1001", email: "a@b.co" }))).status).toBe(400);
    expect(await h.client.rateLimit.count()).toBe(0);
  });

  it("refuses form posts and oversized bodies", async () => {
    expect((await call("proxy.api.verify.start", post(signedUrl("/proxy/api/verify/start"), "orderNumber=1001&email=a@b.co", "application/x-www-form-urlencoded"))).status).toBe(400);
    expect((await call("proxy.api.reviews", post(signedUrl("/proxy/api/reviews"), { content: "x".repeat(20000) }))).status).toBe(400);
  });

  it("a review submission without a valid session is refused", async () => {
    const res = await call("proxy.api.reviews", post(signedUrl("/proxy/api/reviews"), { sessionToken: "forged", productId: "500", rating: 5, content: "hi" }));
    expect(res.status).toBe(401);
    expect(await h.client.review.count()).toBe(0);
  });
});
