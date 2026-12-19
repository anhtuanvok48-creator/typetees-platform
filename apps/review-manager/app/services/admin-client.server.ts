// Admin API access outside a request (webhook jobs, backfill): uses the stored
// offline session for the shop. Isolated here so tests can replace it.

import { unauthenticated } from "../shopify.server";
import type { AdminGraphql } from "./shopify-admin.server";

export async function adminGraphqlFor(shop: string): Promise<AdminGraphql> {
  const { admin } = await unauthenticated.admin(shop);
  return admin.graphql as unknown as AdminGraphql;
}
