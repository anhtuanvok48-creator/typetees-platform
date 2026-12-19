import { h, json, rawOrder, setupHarness, SHOP } from "../../test/harness";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkCode, OTP_MAX_ATTEMPTS, OTP_TTL_MS, readSessionToken, START_MESSAGE, startVerification } from "../verification.server";
import { submitReview, SUBMITTED_MESSAGE } from "../review-submit.server";
import { runOnce } from "../../worker.server";
import { setEmailTransportForTests, type EmailMessage } from "../email/transport.server";

setupHarness();

const EMAIL = "Emily.Johnson@Example.com";
let sent: EmailMessage[] = [];
let failNext: Error | null = null;
const gql = async () => h.graphql;

beforeEach(() => {
  sent = [];
  failNext = null;
  setEmailTransportForTests({
    name: "fake",
    async send(m) {
      if (failNext) {
        const e = failNext;
        failNext = null;
        throw e;
      }
      sent.push(m);
    },
  });
});
afterEach(() => setEmailTransportForTests(null));

function shopifyHas(order: unknown) {
  h.graphql.mockImplementation(async (q: string) => {
    if (q.includes("ReviewOrderByName")) return json({ data: { orders: { nodes: order ? [order] : [] } } });
    if (q.includes("ReviewOrderById")) return json({ data: { order } });
    return json({ data: {} });
  });
}

async function drain(now = new Date()) {
  while (await runOnce(now)) {
    /* run all */
  }
}

function codeFrom(m: EmailMessage) {
  return /(\d{6})/.exec(m.text)?.[1] as string;
}

async function verified(order = rawOrder({}, [{ product: 500 }, { product: 501 }])) {
  shopifyHas(order);
  const s = await startVerification({ shop: SHOP, orderNumber: "1001", email: EMAIL }, gql);
  if (!s.ok) throw new Error("start failed");
  await drain();
  const c = await checkCode({ verificationId: s.verificationId, code: codeFrom(sent.at(-1) as EmailMessage) }, gql);
  if (!c.ok) throw new Error(`check failed: ${c.error}`);
  return c;
}

describe("M2 order verification (spec 3.3–3.5)", () => {
  it("sends a 6-digit code to a matching order and stores only its hash", async () => {
    shopifyHas(rawOrder());
    const r = await startVerification({ shop: SHOP, orderNumber: " #1001 ", email: "  emily.johnson@EXAMPLE.com " }, gql);
    expect(r).toMatchObject({ ok: true, message: START_MESSAGE });
    await drain();
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("emily.johnson@example.com");
    const code = codeFrom(sent[0]);
    const row = await h.client.reviewVerification.findFirstOrThrow();
    expect(row.otpHash).not.toContain(code);
    expect(row.otpHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeLessThanOrEqual(OTP_TTL_MS + 1000);
    const job = await h.client.job.findFirstOrThrow({ where: { type: "send_email" } });
    expect(JSON.stringify(job.payload)).not.toContain(code);
    expect(JSON.stringify(job.payload)).not.toMatch(/example\.com/i);
  });

  it("answers the same way for a wrong email, an unknown order and an ineligible order, and sends nothing", async () => {
    shopifyHas(rawOrder());
    const wrong = await startVerification({ shop: SHOP, orderNumber: "1001", email: "someone@else.com" }, gql);
    shopifyHas(null);
    const unknown = await startVerification({ shop: SHOP, orderNumber: "1002", email: EMAIL }, gql);
    shopifyHas(rawOrder({ displayFinancialStatus: "PENDING" }));
    const unpaid = await startVerification({ shop: SHOP, orderNumber: "1003", email: EMAIL }, gql);
    for (const r of [wrong, unknown, unpaid]) {
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.message).toBe(START_MESSAGE);
      if (r.ok) expect(r.verificationId).toMatch(/^c[a-z0-9]{24}$/);
    }
    await drain();
    expect(sent).toHaveLength(0);
    expect(await h.client.reviewVerification.count()).toBe(0);
  });

  it("rejects malformed input", async () => {
    expect(await startVerification({ shop: SHOP, orderNumber: "", email: EMAIL }, gql)).toMatchObject({ ok: false, error: "invalid_input" });
    expect(await startVerification({ shop: SHOP, orderNumber: "1001", email: "nope" }, gql)).toMatchObject({ ok: false, error: "invalid_input" });
  });

  it("fails safely when Shopify is unavailable", async () => {
    h.graphql.mockImplementation(async () => json({ errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }] }));
    expect(await startVerification({ shop: SHOP, orderNumber: "1001", email: EMAIL }, gql)).toMatchObject({ ok: false, error: "unavailable" });
  });

  it("verifies a correct code once; the code can't be reused", async () => {
    shopifyHas(rawOrder({}, [{ product: 500 }]));
    const s = await startVerification({ shop: SHOP, orderNumber: "1001", email: EMAIL }, gql);
    await drain();
    if (!s.ok) throw new Error();
    const code = codeFrom(sent[0]);
    const ok = await checkCode({ verificationId: s.verificationId, code }, gql);
    expect(ok).toMatchObject({ ok: true, orderName: "#1001" });
    if (ok.ok) {
      expect(ok.products).toEqual([expect.objectContaining({ productId: "gid://shopify/Product/500", canReview: true, status: "ELIGIBLE" })]);
      expect(readSessionToken(ok.sessionToken)).toBe(s.verificationId);
      expect(JSON.stringify(ok)).not.toMatch(/example\.com|Johnson|gid:\/\/shopify\/Order/i);
    }
    expect(await checkCode({ verificationId: s.verificationId, code }, gql)).toMatchObject({ ok: false, error: "invalid_code" });
  });

  it("an expired code can't be used", async () => {
    shopifyHas(rawOrder());
    const s = await startVerification({ shop: SHOP, orderNumber: "1001", email: EMAIL }, gql);
    await drain();
    if (!s.ok) throw new Error();
    const later = new Date(Date.now() + OTP_TTL_MS + 1000);
    expect(await checkCode({ verificationId: s.verificationId, code: codeFrom(sent[0]) }, gql, later)).toMatchObject({ ok: false, error: "expired" });
  });

  it("locks the code after the attempt limit, even with the right code afterwards", async () => {
    shopifyHas(rawOrder());
    const s = await startVerification({ shop: SHOP, orderNumber: "1001", email: EMAIL }, gql);
    await drain();
    if (!s.ok) throw new Error();
    const right = codeFrom(sent[0]);
    const wrong = right === "000000" ? "111111" : "000000";
    const results = [];
    for (let i = 0; i < OTP_MAX_ATTEMPTS; i++) results.push((await checkCode({ verificationId: s.verificationId, code: wrong }, gql)) as { error?: string });
    expect(results.slice(0, -1).every((r) => r.error === "invalid_code")).toBe(true);
    expect(results.at(-1)?.error).toBe("too_many_attempts");
    expect(await checkCode({ verificationId: s.verificationId, code: right }, gql)).toMatchObject({ ok: false, error: "too_many_attempts" });
  });

  it("a new code invalidates the previous one; resend is limited by a cooldown", async () => {
    shopifyHas(rawOrder());
    const t0 = new Date();
    const first = await startVerification({ shop: SHOP, orderNumber: "1001", email: EMAIL }, gql, t0);
    expect(await startVerification({ shop: SHOP, orderNumber: "1001", email: EMAIL }, gql, new Date(t0.getTime() + 10_000))).toMatchObject({ ok: false, error: "rate_limited" });
    const t1 = new Date(t0.getTime() + 61_000);
    const second = await startVerification({ shop: SHOP, orderNumber: "1001", email: EMAIL }, gql, t1);
    await drain(t1);
    if (!first.ok || !second.ok) throw new Error();
    const [code1, code2] = sent.map(codeFrom);
    expect(await checkCode({ verificationId: first.verificationId, code: code1 }, gql, t1)).toMatchObject({ ok: false, error: "invalid_code" });
    expect(await checkCode({ verificationId: second.verificationId, code: code2 }, gql, t1)).toMatchObject({ ok: true });
    expect(await h.client.reviewVerification.findUniqueOrThrow({ where: { id: first.verificationId } })).toMatchObject({ emailEncrypted: null });
  });

  it("the rate limit also applies to a wrong email, so it reveals nothing", async () => {
    shopifyHas(rawOrder());
    const t = new Date();
    for (let i = 0; i < 10; i++) await startVerification({ shop: SHOP, orderNumber: "1001", email: `x${i}@else.com` }, gql, t);
    expect(await startVerification({ shop: SHOP, orderNumber: "1001", email: EMAIL }, gql, t)).toMatchObject({ ok: false, error: "rate_limited" });
  });

  it("an email delivery failure is retried by the job queue", async () => {
    shopifyHas(rawOrder());
    await startVerification({ shop: SHOP, orderNumber: "1001", email: EMAIL }, gql);
    failNext = new Error("provider down");
    await drain();
    expect(sent).toHaveLength(0);
    await drain(new Date(Date.now() + 60_000));
    expect(sent).toHaveLength(1);
  });
});

describe("M3 review submission (spec 2.1–2.4, 3.6–3.8)", () => {
  it("creates a PENDING review with the abbreviated name, private email apart, an audit entry and a confirmation email", async () => {
    const v = await verified();
    sent = [];
    const r = await submitReview({ shop: SHOP, sessionToken: v.sessionToken, productId: "gid://shopify/Product/500", rating: "5", content: "  Love it.\r\nGreat mug  " }, gql);
    expect(r).toEqual({ ok: true, message: SUBMITTED_MESSAGE, remaining: 1 });
    const review = await h.client.review.findFirstOrThrow({ include: { customer: true, auditLogs: true } });
    expect(review).toMatchObject({ status: "PENDING", rating: 5, content: "Love it.\nGreat mug", customerNameDisplay: "Emily J.", verifiedPurchase: true, shopifyOrderId: "gid://shopify/Order/1001" });
    expect(review.customer?.emailEncrypted).toBeTruthy();
    expect(review.customer?.emailEncrypted).not.toMatch(/example/i);
    expect(review.auditLogs).toEqual([expect.objectContaining({ actorType: "CUSTOMER", action: "submitted", newStatus: "PENDING" })]);
    await drain();
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain("waiting for approval");
    expect(sent[0].text).not.toMatch(/published/i);
  });

  it("blocks a duplicate review for the same order and product", async () => {
    const v = await verified();
    const body = { shop: SHOP, sessionToken: v.sessionToken, productId: "500", rating: 4, content: "Nice" };
    expect((await submitReview(body, gql)).ok).toBe(true);
    expect(await submitReview(body, gql)).toMatchObject({ ok: false, error: "already_reviewed" });
    expect(await h.client.review.count()).toBe(1);
  });

  it("concurrent duplicate submissions create one review", async () => {
    const v = await verified();
    const body = { shop: SHOP, sessionToken: v.sessionToken, productId: "500", rating: 4, content: "Nice" };
    const rs = await Promise.all([submitReview(body, gql), submitReview(body, gql), submitReview(body, gql)]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(await h.client.review.count()).toBe(1);
  });

  it("rejects invalid ratings and empty or oversized content", async () => {
    const v = await verified();
    const base = { shop: SHOP, sessionToken: v.sessionToken, productId: "500", content: "ok" };
    for (const rating of [0, 6, 4.5, "5 stars", null, "", "3.0"]) expect(await submitReview({ ...base, rating }, gql)).toMatchObject({ ok: false, error: "invalid_rating" });
    for (const content of ["", "   \n ", null, 42, "x".repeat(5001)]) expect(await submitReview({ ...base, rating: 3, content }, gql)).toMatchObject({ ok: false, error: "invalid_content" });
    expect(await h.client.review.count()).toBe(0);
  });

  it("refuses products outside the verified order and a forged or expired session", async () => {
    const v = await verified();
    expect(await submitReview({ shop: SHOP, sessionToken: v.sessionToken, productId: "999", rating: 5, content: "x" }, gql)).toMatchObject({ ok: false, error: "invalid_product" });
    expect(await submitReview({ shop: SHOP, sessionToken: v.sessionToken, productId: "gid://shopify/Order/1001", rating: 5, content: "x" }, gql)).toMatchObject({ ok: false, error: "invalid_product" });
    const [id, exp] = v.sessionToken.split(".");
    expect(await submitReview({ shop: SHOP, sessionToken: `${id}.${Number(exp) + 99999}.${"0".repeat(64)}`, productId: "500", rating: 5, content: "x" }, gql)).toMatchObject({ ok: false, error: "session_expired" });
    expect(await submitReview({ shop: SHOP, sessionToken: v.sessionToken, productId: "500", rating: 5, content: "x" }, gql, new Date(Date.now() + 31 * 60 * 1000))).toMatchObject({ ok: false, error: "session_expired" });
  });

  it("re-checks eligibility at submission: a product refunded after verification can't be reviewed", async () => {
    const v = await verified(rawOrder({}, [{ product: 500 }, { product: 501 }]));
    shopifyHas(rawOrder({ displayFinancialStatus: "PARTIALLY_REFUNDED" }, [{ product: 500, refunded: 1 }, { product: 501 }]));
    expect(await submitReview({ shop: SHOP, sessionToken: v.sessionToken, productId: "500", rating: 5, content: "x" }, gql)).toMatchObject({ ok: false, error: "not_eligible" });
    expect((await submitReview({ shop: SHOP, sessionToken: v.sessionToken, productId: "501", rating: 5, content: "x" }, gql)).ok).toBe(true);
  });

  it("an unfulfilled product is listed but can't be reviewed", async () => {
    const v = await verified(rawOrder({}, [{ product: 500 }, { product: 501, fulfilled: 0 }]));
    expect(v.products.find((p) => p.productId.endsWith("/501"))).toMatchObject({ canReview: false, status: "NOT_FULFILLED" });
    expect(await submitReview({ shop: SHOP, sessionToken: v.sessionToken, productId: "501", rating: 5, content: "x" }, gql)).toMatchObject({ ok: false, error: "not_eligible" });
  });

  it("after the last product is reviewed the session ends and the stored email is erased", async () => {
    const v = await verified(rawOrder({}, [{ product: 500 }]));
    expect(await submitReview({ shop: SHOP, sessionToken: v.sessionToken, productId: "500", rating: 5, content: "x" }, gql)).toMatchObject({ ok: true, remaining: 0 });
    const row = await h.client.reviewVerification.findFirstOrThrow();
    expect(row.consumedAt).not.toBeNull();
    expect(row.emailEncrypted).toBeNull();
  });
});
