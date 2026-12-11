import type { ActionFunctionArgs } from "react-router";
import { log } from "../services/logger.server";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { payload, session, topic, shop } = await authenticate.webhook(request);
  log.info("webhook.received", { shop, topic });

  const current = (payload as { current?: unknown }).current;
  if (!Array.isArray(current)) {
    console.warn(`Ignoring ${topic} webhook for ${shop}: no current scopes`);
    return new Response();
  }

  if (session) {
    await db.session.update({
      where: { id: session.id },
      data: { scope: current.join(",") },
    });
  }
  return new Response();
};
