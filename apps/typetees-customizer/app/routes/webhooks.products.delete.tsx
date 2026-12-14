// Milestone 6 (design §3.6, E5): a Studio-managed product was deleted in
// Shopify. Marks the application `deleted`; no Shopify call.
import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { log } from "../services/logger.server";
import { handleProductDelete } from "../models/studio-application-ops.server";
import { studioEnabled } from "../models/studio-admin.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload, webhookId } = await authenticate.webhook(request);
  if (!studioEnabled()) return new Response();
  const p = payload as { id?: number };
  if (!p.id) return new Response();
  const result = await handleProductDelete(shop, { webhookId: webhookId ?? null, productId: `gid://shopify/Product/${p.id}` });
  if (result.result !== "no_application") log.info("webhook.studio_product_delete", { shop, topic, result: result.result });
  return new Response();
};
