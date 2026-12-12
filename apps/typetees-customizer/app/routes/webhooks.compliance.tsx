import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { anonymizeCustomer, designsForCustomer } from "../models/designs.server";
import { deleteAllShopFiles } from "../models/files.server";
import { deleteJobsForShop } from "../models/jobs.server";
import { deleteStudioDataForShop, deleteUnusedTemplateSnapshots } from "../models/studio.server";
import { log } from "../services/logger.server";

// Mandatory privacy webhooks.
// - customers/data_request: we store only designs linked to a customer id; logged for the merchant to fulfil.
// - customers/redact: unlink designs from the customer (order designs stay for fulfilment, without personal data).
// - shop/redact: delete everything stored for the shop, including files.

interface CustomerPayload {
  customer?: { id?: number | string };
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  log.info("webhook.received", { shop, topic });
  const customerId = String((payload as CustomerPayload)?.customer?.id ?? "");

  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST": {
      const designs = customerId ? await designsForCustomer(shop, customerId) : [];
      log.info("privacy.data_request", { shop, customerId, designs: designs.map((d) => d.id) });
      break;
    }
    case "CUSTOMERS_REDACT": {
      const count = customerId ? await anonymizeCustomer(shop, customerId) : 0;
      log.info("privacy.customer_redacted", { shop, designs: count });
      break;
    }
    case "SHOP_REDACT": {
      // Studio rows reference stored files (RESTRICT), so they go first.
      await deleteStudioDataForShop(shop);
      await deleteAllShopFiles(shop);
      await db.design.deleteMany({ where: { shop } });
      await db.customizerTemplate.deleteMany({ where: { shop } });
      await deleteUnusedTemplateSnapshots(shop);
      await deleteJobsForShop(shop);
      await db.session.deleteMany({ where: { shop } });
      log.info("privacy.shop_redacted", { shop });
      break;
    }
  }
  return new Response();
};
