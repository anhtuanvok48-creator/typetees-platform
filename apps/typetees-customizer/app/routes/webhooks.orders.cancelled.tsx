import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { processOrderCancelled, type OrderPayload } from "../services/orders.server";
import { log } from "../services/logger.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  log.info("webhook.received", { shop, topic });
  await processOrderCancelled(shop, payload as OrderPayload);
  return new Response();
};
