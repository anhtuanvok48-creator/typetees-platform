import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { processRefundCreated } from "../services/orders.server";
import { log } from "../services/logger.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  log.info("webhook.received", { shop, topic });
  await processRefundCreated(shop, payload as Parameters<typeof processRefundCreated>[1]);
  return new Response();
};
