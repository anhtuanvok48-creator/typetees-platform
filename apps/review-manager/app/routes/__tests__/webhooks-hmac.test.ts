// Uses the real Shopify library (no auth mock) to prove webhook HMAC verification.
import { vi } from "vitest";
vi.hoisted(() => {
  process.env.SHOPIFY_API_KEY = "test-key";
  process.env.SHOPIFY_API_SECRET = "test-secret-for-hmac";
  process.env.SHOPIFY_APP_URL = "https://reviews.test";
  process.env.SCOPES = "read_customers,read_orders,read_products,write_app_proxy";
});
import { h, setupHarness, SHOP } from "../../test/harness";
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

setupHarness();

function delivery(body: string, opts: { secret?: string; id?: string; topic?: string } = {}) {
  const hmac = createHmac("sha256", opts.secret ?? "test-secret-for-hmac").update(body).digest("base64");
  return new Request("https://reviews.test/webhooks", {
    method: "POST",
    body,
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Hmac-Sha256": hmac,
      "X-Shopify-Topic": opts.topic ?? "orders/create",
      "X-Shopify-Shop-Domain": SHOP,
      "X-Shopify-API-Version": "2026-10",
      "X-Shopify-Webhook-Id": opts.id ?? "wh-1",
      "X-Shopify-Event-Id": "ev-1",
      "X-Shopify-Triggered-At": new Date().toISOString(),
    },
  });
}

// Imported after the test database exists (the session storage needs a client at construction).
const call = async (req: Request) => {
  const { action } = await import("../webhooks");
  try {
    return await action({ request: req, params: {}, context: {} } as never);
  } catch (thrown) {
    if (thrown instanceof Response) return thrown;
    throw thrown;
  }
};

describe("webhook route HMAC (spec 8.4, 9.1)", () => {
  it("accepts a correctly signed delivery and records it", async () => {
    const res = await call(delivery(JSON.stringify({ id: 1001 })));
    expect(res.status).toBe(200);
    expect(await h.client.webhookEvent.findUniqueOrThrow({ where: { webhookId: "wh-1" } })).toMatchObject({ topic: "ORDERS_CREATE", subjectId: "gid://shopify/Order/1001" });
    expect(await h.client.job.count()).toBe(1);
  });

  it("rejects a wrong signature and stores nothing", async () => {
    const res = await call(delivery(JSON.stringify({ id: 1001 }), { secret: "attacker" }));
    expect(res.status).toBe(401);
    expect(await h.client.webhookEvent.count()).toBe(0);
  });

  it("rejects a body changed after signing", async () => {
    const req = delivery(JSON.stringify({ id: 1001 }));
    const tampered = new Request(req.url, { method: "POST", headers: req.headers, body: JSON.stringify({ id: 9999 }) });
    expect((await call(tampered)).status).toBe(401);
    expect(await h.client.webhookEvent.count()).toBe(0);
  });

  it("records a replayed delivery once", async () => {
    const body = JSON.stringify({ id: 1001 });
    expect((await call(delivery(body))).status).toBe(200);
    expect((await call(delivery(body))).status).toBe(200);
    expect(await h.client.webhookEvent.count()).toBe(1);
    expect(await h.client.job.count()).toBe(1);
  });
});
