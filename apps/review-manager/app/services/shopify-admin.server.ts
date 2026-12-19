// Minimal typed wrapper over the Admin GraphQL client the Shopify library gives us
// (admin.graphql from authenticate.admin / unauthenticated.admin).
// Every failure is turned into a ShopifyError with a kind, so callers can fail
// closed (spec 9.3: "Shopify API unavailable: fail safely; never assume eligibility").

import { log } from "./logger.server";

export type AdminGraphql = (query: string, options?: { variables?: Record<string, unknown> }) => Promise<Response>;

export type ShopifyErrorKind =
  | "unavailable" // network, 5xx, throttled
  | "access_denied" // scope missing
  | "protected_data" // scope present but protected customer data not granted
  | "not_found"
  | "invalid"; // our query or Shopify's answer is malformed

export class ShopifyError extends Error {
  constructor(
    public kind: ShopifyErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "ShopifyError";
  }
}

interface GraphqlError {
  message?: string;
  extensions?: { code?: string };
}

export function classifyGraphqlErrors(errors: GraphqlError[]): ShopifyErrorKind {
  const text = errors.map((e) => `${e.extensions?.code ?? ""} ${e.message ?? ""}`).join(" | ");
  if (/not approved to access|protected customer data/i.test(text)) return "protected_data";
  if (/ACCESS_DENIED|access denied|required access/i.test(text)) return "access_denied";
  if (/THROTTLED|INTERNAL_SERVER_ERROR|timeout/i.test(text)) return "unavailable";
  return "invalid";
}

export async function gql<T>(graphql: AdminGraphql, query: string, variables?: Record<string, unknown>): Promise<T> {
  let res: Response;
  try {
    res = await graphql(query, variables ? { variables } : undefined);
  } catch (err) {
    // The library throws for non-2xx and for GraphQL errors (GraphqlQueryError carries body.errors).
    const body = (err as { body?: { errors?: unknown } }).body;
    const errors = body && Array.isArray((body as { errors?: unknown }).errors) ? ((body as { errors: GraphqlError[] }).errors) : null;
    if (errors) throw new ShopifyError(classifyGraphqlErrors(errors), "Shopify GraphQL error");
    const status = (err as { response?: { code?: number } }).response?.code;
    // Diagnostics only: error class, HTTP status and Shopify's message. No tokens or customer data.
    const thrownStatus = err instanceof Response ? err.status : undefined;
    const shopifyErrors = body && typeof (body as { errors?: unknown }).errors === "string" ? String((body as { errors: string }).errors).slice(0, 300) : undefined;
    log.warn("shopify.graphql_failed", { errName: (err as Error)?.name ?? typeof err, errMessage: String((err as Error)?.message ?? "").slice(0, 300), status, thrownStatus, shopifyErrors });
    if (status === 401 || status === 403) throw new ShopifyError("access_denied", `Shopify refused the request (${status})`);
    // The client can also throw a plain Error carrying Shopify's message (e.g. a missing scope).
    const message = String((err as Error)?.message ?? "");
    const kind = classifyGraphqlErrors([{ message }]);
    if (kind === "access_denied" || kind === "protected_data") throw new ShopifyError(kind, message.slice(0, 300));
    throw new ShopifyError("unavailable", "Shopify request failed");
  }
  if (!res.ok) throw new ShopifyError(res.status >= 500 || res.status === 429 ? "unavailable" : "access_denied", `Shopify HTTP ${res.status}`);
  const json = (await res.json()) as { data?: T; errors?: GraphqlError[] };
  if (json.errors?.length) throw new ShopifyError(classifyGraphqlErrors(json.errors), "Shopify GraphQL error");
  if (!json.data) throw new ShopifyError("invalid", "Shopify returned no data");
  return json.data;
}
