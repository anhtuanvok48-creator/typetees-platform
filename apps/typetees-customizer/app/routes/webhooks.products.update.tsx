// Milestone 6 (design §3.6): a Studio-managed product changed in Shopify.
// Records the change and marks the application `conflict` when the managed
// fields differ from what Studio last wrote. It never writes to Shopify and
// never syncs anything back. Subscription: see the prepared shopify.app.toml
// change in docs/typetees-studio/MILESTONE_6_EXECUTION_REPORT.md (needs approval).
import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { log } from "../services/logger.server";
import { handleProductUpdate } from "../models/studio-application-ops.server";
import { studioGql } from "../studio/shopify/admin.server";
import { studioEnabled } from "../models/studio-admin.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload, webhookId, admin } = await authenticate.webhook(request);
  if (!studioEnabled()) return new Response();
  const p = payload as { admin_graphql_api_id?: string; id?: number; updated_at?: string };
  const productId = p.admin_graphql_api_id ?? (p.id ? `gid://shopify/Product/${p.id}` : "");
  if (!productId) return new Response();
  const gql = admin ? studioGql(shop, admin.graphql as never) : null;
  const result = await handleProductUpdate(shop, { webhookId: webhookId ?? null, productId, updatedAt: p.updated_at ?? null }, gql);
  if (result.result !== "no_application") log.info("webhook.studio_product_update", { shop, topic, result: result.result });
  return new Response();
};
