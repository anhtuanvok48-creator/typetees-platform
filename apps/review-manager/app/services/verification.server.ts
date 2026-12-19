// Customer verification (spec 3.3–3.6, 9.1–9.3; milestone M2). Defaults in decision 0006.
//
// 1. start: order number + email. The order is read live from Shopify (source of truth). When the
//    email matches the order and at least one product can still be reviewed, a 6-digit code is
//    created (only its HMAC is stored), older codes for that order+email are superseded, and the
//    code is emailed through the job queue. The answer is the same in every case, so it never
//    tells whether an order exists or belongs to an email (spec 3.4).
// 2. check: the code. Single use, 5 minutes, 5 wrong tries. Success gives a signed session token
//    (30 minutes) and the order's products with their status, re-read from Shopify.
// Codes and addresses never reach the logs.

import { createHmac, randomBytes, randomInt } from "node:crypto";
import db from "../db.server";
import { emailHash, encrypt, normalizeEmail, safeEqualHex } from "../lib/crypto.server";
import { normalizeOrderName } from "../lib/ids";
import { enqueue } from "../models/jobs.server";
import { productEligibility, type EligibilityStatus, type OrderSnapshot } from "./eligibility";
import { codeEmail } from "./email/templates";
import { hit, limitKey, pruneRateLimits } from "./rate-limit.server";
import { ShopifyError, type AdminGraphql } from "./shopify-admin.server";
import { fetchOrderById, fetchOrderByName } from "./shopify-orders.server";
import { upsertOrder } from "./sync.server";
import { log } from "./logger.server";

export const OTP_TTL_MS = 5 * 60 * 1000; // spec 3.5 (locked)
export const OTP_MAX_ATTEMPTS = 5;
export const SESSION_TTL_MS = 30 * 60 * 1000;
export const RESEND_COOLDOWN_MS = 60 * 1000;
export const MAX_CODES_PER_DAY = 5;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
export const LIMITS = {
  startPerOrder: { max: 10, windowMs: HOUR },
  startPerClient: { max: 30, windowMs: HOUR },
  checkPerClient: { max: 60, windowMs: HOUR },
};

/** Shown for every outcome of `start`, matched or not (spec 3.4). */
export const START_MESSAGE =
  "If the order number and email match an order that can be reviewed, we've sent a 6-digit code to that email. It expires in 5 minutes. Orders from the last 60 days can be verified.";

export type StartResult =
  | { ok: true; verificationId: string; message: string }
  | { ok: false; error: "invalid_input" | "rate_limited" | "unavailable"; message: string };

export type CheckResult =
  | { ok: true; sessionToken: string; expiresAt: string; orderName: string; products: ReviewableProduct[] }
  | { ok: false; error: "invalid_code" | "expired" | "too_many_attempts" | "rate_limited" | "unavailable"; message: string };

export interface ReviewableProduct {
  productId: string;
  title: string;
  variantTitle: string | null;
  imageUrl: string | null;
  status: EligibilityStatus | "ALREADY_REVIEWED";
  canReview: boolean;
}

const MESSAGES = {
  invalid_input: "Enter your order number (for example #1001) and the email address used for the order.",
  rate_limited: "Too many attempts. Please wait a few minutes and try again.",
  unavailable: "We couldn't check your order right now. Please try again in a moment.",
  invalid_code: "That code isn't valid. Check the latest email from us and try again.",
  expired: "That code has expired. Request a new code.",
  too_many_attempts: "Too many incorrect codes. Request a new code.",
} as const;

function otpHash(verificationId: string, code: string) {
  return createHmac("sha256", process.env.EMAIL_HASH_SECRET ?? "").update(`otp:${verificationId}:${code}`).digest("hex");
}

function newCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** Looks like a real id, so a non-match can't be told apart from a match. */
function decoyId() {
  return `c${randomBytes(12).toString("hex").slice(0, 24)}`;
}

function sessionSig(payload: string) {
  return createHmac("sha256", process.env.EMAIL_HASH_SECRET ?? "").update(`session:${payload}`).digest("hex");
}

export function issueSessionToken(verificationId: string, expiresAt: Date) {
  const payload = `${verificationId}.${expiresAt.getTime()}`;
  return `${payload}.${sessionSig(payload)}`;
}

/** Returns the verification id of a valid, unexpired token, else null. */
export function readSessionToken(token: unknown, now = new Date()): string | null {
  if (typeof token !== "string" || token.length > 200) return null;
  const [id, exp, sig] = token.split(".");
  if (!id || !exp || !sig || !/^c[a-z0-9]{10,40}$/.test(id) || !/^\d{10,15}$/.test(exp)) return null;
  if (!safeEqualHex(sig, sessionSig(`${id}.${exp}`))) return null;
  return Number(exp) > now.getTime() ? id : null;
}

/** Deletes finished verification data (spec 9.2: keep OTP data no longer than needed). */
export async function pruneVerifications(now = new Date()) {
  await db.reviewVerification.updateMany({
    where: { emailEncrypted: { not: null }, OR: [{ verifiedAt: null, expiresAt: { lt: now } }, { verifiedAt: { lt: new Date(now.getTime() - SESSION_TTL_MS) } }] },
    data: { emailEncrypted: null },
  });
  await db.reviewVerification.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - DAY) } } });
  await pruneRateLimits(now);
}

async function reviewedProductIds(orderGid: string) {
  const rows = await db.review.findMany({ where: { shopifyOrderId: orderGid }, select: { shopifyProductId: true } });
  return new Set(rows.map((r) => r.shopifyProductId));
}

export async function startVerification(
  input: { shop: string; orderNumber: unknown; email: unknown; clientKey?: string | null },
  graphql: () => Promise<AdminGraphql>,
  now = new Date(),
): Promise<StartResult> {
  const orderName = normalizeOrderName(input.orderNumber);
  const email = normalizeEmail(input.email);
  if (!orderName || !email) return { ok: false, error: "invalid_input", message: MESSAGES.invalid_input };
  const hash = emailHash(email);

  // Every limit is counted before the order is looked at, so hitting one says nothing about a match.
  const within =
    (await hit(limitKey("start-order", orderName), LIMITS.startPerOrder.max, LIMITS.startPerOrder.windowMs, now)) &&
    (!input.clientKey || (await hit(limitKey("start-client", input.clientKey), LIMITS.startPerClient.max, LIMITS.startPerClient.windowMs, now))) &&
    (await hit(limitKey("send-cooldown", orderName, hash), 1, RESEND_COOLDOWN_MS, now)) &&
    (await hit(limitKey("send-day", orderName, hash), MAX_CODES_PER_DAY, DAY, now));
  if (!within) return { ok: false, error: "rate_limited", message: MESSAGES.rate_limited };

  await pruneVerifications(now).catch((err) => log.warn("verification.prune_failed", { err }));

  let order: OrderSnapshot | null;
  try {
    order = await fetchOrderByName(await graphql(), orderName);
  } catch (err) {
    log.warn("verification.shopify_unavailable", { kind: err instanceof ShopifyError ? err.kind : "unknown" });
    return { ok: false, error: "unavailable", message: MESSAGES.unavailable };
  }

  const decoy: StartResult = { ok: true, verificationId: decoyId(), message: START_MESSAGE };
  if (!order) return decoy;
  await upsertOrder(order, now);
  const orderEmail = normalizeEmail(order.email);
  if (!orderEmail || !safeEqualHex(emailHash(orderEmail), hash)) return decoy;
  const reviewed = await reviewedProductIds(order.id);
  const reviewable = productEligibility(order).filter((p) => p.status === "ELIGIBLE" && !reviewed.has(p.productId));
  if (reviewable.length === 0) return decoy;

  const code = newCode();
  const verification = await db.$transaction(async (tx) => {
    const previous = await tx.reviewVerification.findMany({ where: { orderReference: order.id, emailHash: hash }, select: { resendCount: true }, orderBy: { createdAt: "desc" }, take: 1 });
    await tx.reviewVerification.updateMany({
      where: { orderReference: order.id, emailHash: hash, supersededAt: null, verifiedAt: null, consumedAt: null },
      data: { supersededAt: now, emailEncrypted: null },
    });
    const created = await tx.reviewVerification.create({
      data: { emailHash: hash, orderReference: order.id, otpHash: "pending", expiresAt: new Date(now.getTime() + OTP_TTL_MS), resendCount: previous.length ? previous[0].resendCount + 1 : 0, emailEncrypted: encrypt(email) },
    });
    return tx.reviewVerification.update({ where: { id: created.id }, data: { otpHash: otpHash(created.id, code) } });
  });
  // The message (with the code) is stored encrypted in the job; never in plain text, never logged.
  await enqueue("send_email", input.shop, { message: encrypt(JSON.stringify(codeEmail(email, code, OTP_TTL_MS / 60000))), kind: "code" }, { maxAttempts: 3 });
  log.info("verification.code_created", { verification: verification.id });
  return { ok: true, verificationId: verification.id, message: START_MESSAGE };
}

/** The order's products with what the customer may do, re-read from Shopify (spec 3.6, 9.3). */
export async function reviewableProducts(orderGid: string, verifiedEmailHash: string, graphql: AdminGraphql, now = new Date()) {
  const order = await fetchOrderById(graphql, orderGid);
  if (!order) return null;
  await upsertOrder(order, now);
  const orderEmail = normalizeEmail(order.email);
  if (!orderEmail || !safeEqualHex(emailHash(orderEmail), verifiedEmailHash)) return null;
  const reviewed = await reviewedProductIds(order.id);
  const eligibility = productEligibility(order);
  const products = await db.product.findMany({ where: { shopifyProductId: { in: eligibility.map((p) => p.productId) } } });
  const byId = new Map(products.map((p) => [p.shopifyProductId, p]));
  const list: ReviewableProduct[] = eligibility.map((p) => {
    const local = byId.get(p.productId);
    const title = local?.title ?? p.title;
    // Decision 0005: product title first; the variant as a secondary line.
    const variantTitle = local && p.title.startsWith(`${local.title} - `) ? p.title.slice(local.title.length + 3) : null;
    const status: ReviewableProduct["status"] = reviewed.has(p.productId) ? "ALREADY_REVIEWED" : p.status;
    return { productId: p.productId, title, variantTitle, imageUrl: local?.imageUrl ?? p.imageUrl, status, canReview: status === "ELIGIBLE" && local?.productStatus !== "DELETED" };
  });
  return { order, products: list };
}

export async function checkCode(
  input: { verificationId: unknown; code: unknown; clientKey?: string | null },
  graphql: () => Promise<AdminGraphql>,
  now = new Date(),
): Promise<CheckResult> {
  if (input.clientKey && !(await hit(limitKey("check-client", input.clientKey), LIMITS.checkPerClient.max, LIMITS.checkPerClient.windowMs, now))) {
    return { ok: false, error: "rate_limited", message: MESSAGES.rate_limited };
  }
  const id = typeof input.verificationId === "string" && /^c[a-z0-9]{10,40}$/.test(input.verificationId) ? input.verificationId : null;
  const code = typeof input.code === "string" ? input.code.replace(/\s/g, "") : "";
  if (!id || !/^\d{6}$/.test(code)) return { ok: false, error: "invalid_code", message: MESSAGES.invalid_code };

  const v = await db.reviewVerification.findUnique({ where: { id } });
  if (!v || v.supersededAt || v.consumedAt || v.verifiedAt) return { ok: false, error: "invalid_code", message: MESSAGES.invalid_code };
  if (v.expiresAt <= now) return { ok: false, error: "expired", message: MESSAGES.expired };
  if (v.attempts >= OTP_MAX_ATTEMPTS) return { ok: false, error: "too_many_attempts", message: MESSAGES.too_many_attempts };

  if (!safeEqualHex(v.otpHash, otpHash(v.id, code))) {
    const bumped = await db.reviewVerification.updateMany({ where: { id, attempts: { lt: OTP_MAX_ATTEMPTS } }, data: { attempts: { increment: 1 } } });
    const after = await db.reviewVerification.findUnique({ where: { id }, select: { attempts: true } });
    if (!bumped.count || (after?.attempts ?? OTP_MAX_ATTEMPTS) >= OTP_MAX_ATTEMPTS) return { ok: false, error: "too_many_attempts", message: MESSAGES.too_many_attempts };
    return { ok: false, error: "invalid_code", message: MESSAGES.invalid_code };
  }

  // Single use, also under concurrent requests: only one update can set verifiedAt.
  const claimed = await db.reviewVerification.updateMany({ where: { id, verifiedAt: null, supersededAt: null, consumedAt: null, expiresAt: { gt: now } }, data: { verifiedAt: now } });
  if (claimed.count !== 1) return { ok: false, error: "invalid_code", message: MESSAGES.invalid_code };

  let result;
  try {
    result = await reviewableProducts(v.orderReference, v.emailHash, await graphql(), now);
  } catch (err) {
    // Shopify is down: give the code back so the customer can retry with it (fail safe, spec 9.3).
    await db.reviewVerification.updateMany({ where: { id, verifiedAt: now }, data: { verifiedAt: null } });
    log.warn("verification.shopify_unavailable", { kind: err instanceof ShopifyError ? err.kind : "unknown" });
    return { ok: false, error: "unavailable", message: MESSAGES.unavailable };
  }
  if (!result) return { ok: false, error: "invalid_code", message: MESSAGES.invalid_code };
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  log.info("verification.verified", { verification: id });
  return { ok: true, sessionToken: issueSessionToken(id, expiresAt), expiresAt: expiresAt.toISOString(), orderName: result.order.name, products: result.products };
}
