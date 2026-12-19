// Admin API access outside a request (webhook jobs, backfill): uses the stored
// offline session for the shop. Isolated here so tests can replace it.

import { unauthenticated } from "../shopify.server";
import { ShopifyError, type AdminGraphql } from "./shopify-admin.server";

export async function adminGraphqlFor(shop: string): Promise<AdminGraphql> {
  try {
    const { admin } = await unauthenticated.admin(shop);
    return admin.graphql as unknown as AdminGraphql;
  } catch (err) {
    // No stored session: the shop never installed the app or uninstalled it. Retrying can't help.
    if (/could not find a session/i.test(String((err as Error)?.message))) throw new ShopifyError("access_denied", `app is not installed on ${shop}`);
    throw err;
  }
}
