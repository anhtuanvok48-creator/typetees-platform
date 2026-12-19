// Shopify webhook intake (spec 8.4). The route has already verified the HMAC
// (authenticate.webhook). Here every delivery is recorded once, by Shopify's
// webhook id, and turned into a job. The payload itself is not stored: order and
// product jobs re-read the record from Shopify (the source of truth), so an
// out-of-order or replayed delivery can never write stale data.

import db from "../db.server";
import { toGid } from "../lib/ids";
import { enqueue } from "../models/jobs.server";
import { markProductDeleted } from "./sync.server";
import { log } from "./logger.server";

export type Topic =
  | "ORDERS_CREATE"
  | "ORDERS_UPDATED"
  | "ORDERS_CANCELLED"
  | "ORDERS_FULFILLED"
  | "REFUNDS_CREATE"
  | "PRODUCTS_CREATE"
  | "PRODUCTS_UPDATE"
  | "PRODUCTS_DELETE"
  | "APP_UNINSTALLED"
  | "APP_SCOPES_UPDATE";

type Payload = Record<string, unknown> | null | undefined;

/** Which Shopify record a delivery is about. */
export function subjectOf(topic: string, payload: Payload): string | null {
  const p = payload ?? {};
  switch (topic) {
    case "ORDERS_CREATE":
    case "ORDERS_UPDATED":
    case "ORDERS_CANCELLED":
    case "ORDERS_FULFILLED":
      return toGid("Order", p.admin_graphql_api_id) ?? toGid("Order", p.id);
    case "REFUNDS_CREATE":
      return toGid("Order", p.order_id);
    case "PRODUCTS_CREATE":
    case "PRODUCTS_UPDATE":
    case "PRODUCTS_DELETE":
      return toGid("Product", p.admin_graphql_api_id) ?? toGid("Product", p.id);
    default:
      return null;
  }
}

export interface Delivery {
  webhookId: string;
  shop: string;
  topic: string;
  payload: Payload;
}

export type IntakeResult = "queued" | "duplicate" | "processed" | "ignored";

export async function receiveWebhook(d: Delivery): Promise<IntakeResult> {
  const subjectId = subjectOf(d.topic, d.payload);
  let eventId: string;
  try {
    const ev = await db.webhookEvent.create({ data: { webhookId: d.webhookId, shop: d.shop, topic: d.topic, subjectId } });
    eventId = ev.id;
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") {
      log.info("webhook.duplicate", { topic: d.topic, webhookId: d.webhookId });
      return "duplicate";
    }
    throw err;
  }

  switch (d.topic) {
    case "ORDERS_CREATE":
    case "ORDERS_UPDATED":
    case "ORDERS_CANCELLED":
    case "ORDERS_FULFILLED":
    case "REFUNDS_CREATE":
      if (!subjectId) return ignore(eventId, "no order id in payload");
      await enqueue("sync_order", d.shop, { orderId: subjectId }, { dedupeKey: `order:${subjectId}` });
      return "queued";
    case "PRODUCTS_CREATE":
    case "PRODUCTS_UPDATE":
      if (!subjectId) return ignore(eventId, "no product id in payload");
      await enqueue("sync_product", d.shop, { productId: subjectId }, { dedupeKey: `product:${subjectId}` });
      return "queued";
    case "PRODUCTS_DELETE":
      if (!subjectId) return ignore(eventId, "no product id in payload");
      await markProductDeleted(subjectId);
      await markEvents({ ids: [eventId] }, "PROCESSED");
      return "processed";
    case "APP_UNINSTALLED":
      await db.session.deleteMany({ where: { shop: d.shop } });
      await markEvents({ ids: [eventId] }, "PROCESSED");
      return "processed";
    case "APP_SCOPES_UPDATE": {
      const current = (d.payload as { current?: unknown })?.current;
      if (Array.isArray(current)) await db.session.updateMany({ where: { shop: d.shop }, data: { scope: current.join(",") } });
      await markEvents({ ids: [eventId] }, "PROCESSED");
      return "processed";
    }
    default:
      return ignore(eventId, `topic ${d.topic} not handled`);
  }
}

async function ignore(eventId: string, reason: string): Promise<IntakeResult> {
  await db.webhookEvent.update({ where: { id: eventId }, data: { status: "IGNORED", lastError: reason, processedAt: new Date() } });
  return "ignored";
}

/** Marks events finished. By subject: every RECEIVED event for that record received before `before`. */
export async function markEvents(
  where: { ids: string[] } | { subjectId: string; before: Date },
  status: "PROCESSED" | "FAILED",
  error?: string,
) {
  const filter =
    "ids" in where
      ? { id: { in: where.ids } }
      : { subjectId: where.subjectId, status: { in: ["RECEIVED" as const, "FAILED" as const] }, receivedAt: { lte: where.before } };
  await db.webhookEvent.updateMany({
    where: filter,
    data: { status, processedAt: new Date(), lastError: error?.slice(0, 1000) ?? null, attempts: { increment: 1 } },
  });
}
