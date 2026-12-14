// The single Admin GraphQL client for Milestone 6 Studio code (decision I2).
// - Every mutation calls the write guard before it is sent.
// - Top-level GraphQL errors become ShopifyApiError; THROTTLED is retried.
// - Nothing here logs variables, URLs or tokens.

import type { AdminGraphql } from "../../models/templates.server";
import { assertStudioWriteAllowed } from "./guard.server";

export type StudioGql = <T = Record<string, unknown>>(query: string, variables?: Record<string, unknown>) => Promise<T>;

export interface ShopifyUserError {
  field?: string[] | null;
  message: string;
  code?: string | null;
}

export class ShopifyApiError extends Error {
  constructor(
    message: string,
    readonly code: string = "SHOPIFY_ERROR",
    readonly userErrors: ShopifyUserError[] = [],
  ) {
    super(message);
    this.name = "ShopifyApiError";
  }
}

const MUTATION = /^\s*(?:#graphql\s*)?mutation\b/;

export function isMutation(query: string) {
  return MUTATION.test(query);
}

/** Mutation root field names of a query document (for audit and tests). */
export function mutationRoots(query: string): string[] {
  if (!isMutation(query)) return [];
  const body = query.slice(query.indexOf("{") + 1);
  return [...body.matchAll(/^\s*(\w+)\s*\(/gm)].map((m) => m[1]).filter((n) => n !== "userErrors");
}

/**
 * Wraps an Admin `graphql` function (from authenticate.admin or
 * unauthenticated.admin) for one shop. Mutations are refused unless the shop
 * passes assertStudioWriteAllowed.
 */
export function studioGql(shop: string, graphql: AdminGraphql, opts: { sleep?: (ms: number) => Promise<void> } = {}): StudioGql {
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  return async <T,>(query: string, variables: Record<string, unknown> = {}) => {
    if (isMutation(query)) assertStudioWriteAllowed(shop);
    for (let attempt = 1; ; attempt++) {
      let json: { data?: unknown; errors?: unknown };
      try {
        const res = await graphql(query, { variables });
        json = (await res.json()) as typeof json;
      } catch (err) {
        // The library throws GraphqlQueryError with the response body attached.
        const body = (err as { body?: { errors?: unknown } }).body;
        if (!body) throw new ShopifyApiError(`Shopify request failed: ${(err as Error).message}`.slice(0, 500), "NETWORK");
        json = { errors: body.errors ?? body };
      }
      if (json.errors) {
        const text = JSON.stringify(json.errors);
        if (/THROTTLED/i.test(text) && attempt < 4) {
          await sleep(1000 * 2 ** attempt);
          continue;
        }
        const code = /ACCESS_DENIED/.test(text) ? "ACCESS_DENIED" : /THROTTLED/.test(text) ? "THROTTLED" : "GRAPHQL_ERROR";
        throw new ShopifyApiError(`Shopify API error: ${text}`.slice(0, 1000), code);
      }
      return json.data as T;
    }
  };
}

/** Throws when a mutation payload reports userErrors. */
export function expectNoUserErrors(root: string, payload: { userErrors?: ShopifyUserError[] } | null | undefined) {
  const errors = payload?.userErrors ?? [];
  if (!payload) throw new ShopifyApiError(`Shopify returned no ${root} payload.`, "EMPTY_PAYLOAD");
  if (errors.length) throw new ShopifyApiError(`Shopify rejected ${root}: ${errors.map((e) => e.message).join("; ")}`.slice(0, 1000), "USER_ERRORS", errors);
}
