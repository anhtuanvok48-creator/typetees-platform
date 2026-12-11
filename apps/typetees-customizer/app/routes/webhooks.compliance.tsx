import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { deleteShopData } from "../models/customizer.server";

// Mandatory privacy webhooks. Designs are not linked to customers, so customer
// requests have nothing to export or erase; shop/redact removes all shop data.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);

  if (topic === "SHOP_REDACT") {
    await deleteShopData(shop);
  }
  return new Response();
};
