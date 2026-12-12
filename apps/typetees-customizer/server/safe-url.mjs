// Request URLs as they may appear in logs. Query values that grant access or
// identify a customer are replaced, so access logs never hold a usable design
// link, signed file link, Shopify session token or proxy signature.

/** Query parameters whose values are never logged (compared case-insensitively). */
export const SENSITIVE_PARAMS = new Set([
  "token", // design access token (/proxy/designs/:id?token=)
  "sig", // signed file links (/files/:id?exp=&sig=)
  "signature", // Shopify app proxy signature
  "hmac", // Shopify admin / OAuth HMAC
  "id_token", // Shopify session token (JWT) on embedded admin requests
  "session",
  "code", // OAuth authorization code
  "state",
  "access_token",
  "logged_in_customer_id", // app proxy: identifies a customer
]);

export const REDACTED = "[redacted]";

/**
 * Returns the URL with sensitive query values replaced. Paths and harmless
 * parameters (shop, timestamp, path_prefix, exp…) are kept for debugging.
 */
export function safeUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl === "") return rawUrl ?? "";
  const q = rawUrl.indexOf("?");
  if (q === -1) return rawUrl;
  const path = rawUrl.slice(0, q);
  const hashAt = rawUrl.indexOf("#", q);
  const query = rawUrl.slice(q + 1, hashAt === -1 ? undefined : hashAt);
  const parts = query.split("&").map((pair) => {
    if (pair === "") return pair;
    const eq = pair.indexOf("=");
    const rawKey = eq === -1 ? pair : pair.slice(0, eq);
    let key = rawKey;
    try {
      key = decodeURIComponent(rawKey.replace(/\+/g, " "));
    } catch {
      // Malformed escapes: judge the raw key.
    }
    if (eq !== -1 && SENSITIVE_PARAMS.has(key.toLowerCase())) return `${rawKey}=${REDACTED}`;
    return pair;
  });
  return `${path}?${parts.join("&")}`;
}

/** morgan format: the "tiny" format with the URL passed through safeUrl. */
export function safeTinyFormat(tokens, req, res) {
  return [
    tokens.method(req, res),
    safeUrl(req.originalUrl || req.url),
    tokens.status(req, res),
    tokens.res(req, res, "content-length") ?? "-",
    "-",
    tokens["response-time"](req, res),
    "ms",
  ].join(" ");
}
