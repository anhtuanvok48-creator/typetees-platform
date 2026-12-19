// Storefront requests arrive through the Shopify app proxy (https://{shop}/apps/reviews/*).
// Shopify signs every proxied request; authenticate.public.appProxy rejects unsigned or
// tampered ones with 400 (spec 9.1). Nothing else identifies the customer: verification is
// by code, and later steps use the signed session token in the body.

import { authenticate } from "../shopify.server";
import { adminGraphqlFor } from "../services/admin-client.server";

export const MAX_BODY_BYTES = 16 * 1024;

export async function authenticateProxy(request: Request) {
  const ctx = await authenticate.public.appProxy(request);
  const shop = ctx.session?.shop ?? null;
  // Shopify passes the shopper's address first in X-Forwarded-For; used only as a rate-limit key (hashed).
  const clientKey = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null;
  return { shop, clientKey, liquid: ctx.liquid, graphql: () => adminGraphqlFor(shop as string) };
}

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

/** JSON bodies only (blocks plain HTML form posts from other sites), size-limited. */
export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  if (request.method !== "POST") return null;
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return null;
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const STATUS_FOR_ERROR: Record<string, number> = {
  invalid_input: 400,
  invalid_code: 400,
  expired: 400,
  too_many_attempts: 429,
  rate_limited: 429,
  unavailable: 503,
  session_expired: 401,
  invalid_rating: 400,
  invalid_content: 400,
  invalid_product: 400,
  not_eligible: 409,
  already_reviewed: 409,
};
