import type { ActionFunctionArgs } from "react-router";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { handleCustomerRedact, handleDataRequest, handleShopRedact } from "../services/privacy.server";
import { log } from "../services/logger.server";

// Mandatory privacy webhooks. Processed inline (small, local DB work), recorded once per webhook id.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload, webhookId } = await authenticate.webhook(request);
  try {
    await db.webhookEvent.create({ data: { webhookId, shop, topic: String(topic) } });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") return new Response();
    throw err;
  }
  const p = payload as Parameters<typeof handleCustomerRedact>[1];
  switch (String(topic)) {
    case "CUSTOMERS_DATA_REQUEST":
      await handleDataRequest(shop, p);
      break;
    case "CUSTOMERS_REDACT":
      await handleCustomerRedact(shop, p);
      break;
    case "SHOP_REDACT":
      await handleShopRedact(shop);
      break;
  }
  await db.webhookEvent.update({ where: { webhookId }, data: { status: "PROCESSED", processedAt: new Date() } });
  log.info("webhook.received", { shop, topic });
  return new Response();
};
