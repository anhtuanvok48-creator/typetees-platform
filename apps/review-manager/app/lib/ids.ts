// Shopify identifiers are stored as Admin GraphQL GIDs everywhere (decision 0001).
// These helpers accept a GID or a bare numeric id (REST webhook payloads) and
// return the GID, or null for anything else. Nothing from the browser is ever
// turned into an id without passing through one of these.

export type GidType = "Order" | "Product" | "LineItem" | "Customer";

export function toGid(type: GidType, raw: unknown): string | null {
  const v = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  if (/^[1-9]\d{0,19}$/.test(v)) return `gid://shopify/${type}/${v}`;
  const m = /^gid:\/\/shopify\/([A-Za-z]+)\/([1-9]\d{0,19})$/.exec(v);
  return m && m[1] === type ? v : null;
}

export function numericId(gid: string): string {
  const m = /\/(\d+)$/.exec(gid);
  if (!m) throw new Error(`not a GID: ${gid}`);
  return m[1];
}

/**
 * Normalizes what a customer types as an order number ("1001", "#1001", " #1001 ")
 * to Shopify's order name format ("#1001"). Returns null for anything else.
 */
export function normalizeOrderName(raw: unknown): string | null {
  const v = typeof raw === "string" ? raw.trim().replace(/^#/, "") : "";
  return /^[A-Za-z0-9-]{1,32}$/.test(v) ? `#${v}` : null;
}
