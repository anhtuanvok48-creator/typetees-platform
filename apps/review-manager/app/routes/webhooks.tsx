import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { receiveWebhook } from "../services/webhooks.server";
import { log } from "../services/logger.server";

// One endpoint for every order, product and app webhook (shopify.app.toml).
// authenticate.webhook verifies X-Shopify-Hmac-Sha256 over the raw body with the
// app secret and throws a 401 response otherwise (spec 8.4, 9.1).
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload, webhookId } = await authenticate.webhook(request);
  const result = await receiveWebhook({ webhookId, shop, topic: String(topic), payload: payload as Record<string, unknown> });
  log.info("webhook.received", { shop, topic, result });
  return new Response();
};
