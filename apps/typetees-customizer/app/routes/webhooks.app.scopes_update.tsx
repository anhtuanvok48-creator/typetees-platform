import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { payload, session, topic, shop } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);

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
