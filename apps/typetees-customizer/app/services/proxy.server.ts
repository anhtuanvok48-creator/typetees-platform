import { authenticate } from "../shopify.server";
import { HttpError } from "./http.server";
import { clientKey, rateLimit } from "./rate-limit.server";

/** Shop-wide ceiling = this many times the per-client limit. */
const SHOP_LIMIT_FACTOR = 25;

export interface ProxyContext {
  shop: string;
  /** Numeric customer id when the shopper is logged in, else null. Set by Shopify, signed. */
  customerId: string | null;
}

/**
 * Verifies the app proxy signature and returns the shop and logged-in customer.
 * Shopify adds `logged_in_customer_id` to every proxied request and signs it,
 * so it can be trusted.
 */
export async function requireProxy(request: Request, limit?: { name: string; max: number; windowMs: number }) {
  const { session } = await authenticate.public.appProxy(request);
  const url = new URL(request.url);
  const shop = session?.shop ?? null;
  if (!shop) throw new HttpError(401, "The Typetees app isn't installed on this store.");
  if (limit) {
    // Per client, plus a per-shop ceiling: the client key comes from forwarded
    // headers, which a determined client can vary, so the shop cap bounds abuse.
    const perClient = rateLimit(`${limit.name}:${shop}:${clientKey(request)}`, limit.max, limit.windowMs);
    const perShop = perClient.ok ? rateLimit(`${limit.name}:${shop}:*`, limit.max * SHOP_LIMIT_FACTOR, limit.windowMs) : perClient;
    const r = perClient.ok ? perShop : perClient;
    if (!r.ok) throw new HttpError(429, "Too many requests. Try again shortly.", { error: "rate_limited", retryAfter: r.retryAfter });
  }
  const customer = url.searchParams.get("logged_in_customer_id");
  return { shop, customerId: customer && /^\d+$/.test(customer) ? customer : null } satisfies ProxyContext;
}

export function toProductGid(raw: unknown): string | null {
  const v = String(raw ?? "").trim();
  if (/^\d+$/.test(v)) return `gid://shopify/Product/${v}`;
  return /^gid:\/\/shopify\/Product\/\d+$/.test(v) ? v : null;
}

export function toVariantGid(raw: unknown): string | null {
  const v = String(raw ?? "").trim();
  if (/^\d+$/.test(v)) return `gid://shopify/ProductVariant/${v}`;
  return /^gid:\/\/shopify\/ProductVariant\/\d+$/.test(v) ? v : null;
}

export async function readJsonBody(request: Request, maxBytes: number): Promise<Record<string, unknown>> {
  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new HttpError(413, "Request too large.");
  const raw = await request.text();
  if (raw.length > maxBytes) throw new HttpError(413, "Request too large.");
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new HttpError(400, "Invalid JSON.");
}
