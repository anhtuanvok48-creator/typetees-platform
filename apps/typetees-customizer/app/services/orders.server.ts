// Links storefront designs to Shopify orders and queues print file generation.
// Shopify stays the source of truth for the order; the app only reads it and
// records which design belongs to which line item.

import { linkDesignToOrder, setDesignStatus } from "../models/designs.server";
import { enqueue } from "../models/jobs.server";
import db from "../db.server";
import { log } from "./logger.server";

interface LineItemPayload {
  id?: number | string;
  admin_graphql_api_id?: string;
  product_id?: number | string | null;
  properties?: { name?: string; value?: unknown }[] | null;
}

export interface OrderPayload {
  id?: number | string;
  admin_graphql_api_id?: string;
  name?: string;
  created_at?: string;
  line_items?: LineItemPayload[];
}

export function designIdFromLineItem(item: LineItemPayload): string | null {
  const prop = item.properties?.find((p) => p?.name === "_design_id");
  const value = typeof prop?.value === "string" ? prop.value.trim() : "";
  return /^[a-z0-9]{10,40}$/.test(value) ? value : null;
}

export async function processOrderCreated(shop: string, order: OrderPayload) {
  const orderId = order.admin_graphql_api_id ?? (order.id ? `gid://shopify/Order/${order.id}` : null);
  if (!orderId) return { linked: 0, skipped: 0 };
  let linked = 0;
  let skipped = 0;

  for (const item of order.line_items ?? []) {
    const designId = designIdFromLineItem(item);
    if (!designId) continue;
    const lineItemId = item.admin_graphql_api_id ?? `gid://shopify/LineItem/${item.id}`;

    const result = await linkDesignToOrder({
      shop,
      designId,
      orderId,
      orderName: order.name ?? "",
      lineItemId,
      orderedAt: order.created_at ? new Date(order.created_at) : new Date(),
    });
    if (!result.linked) {
      skipped++;
      log.warn("order.design_not_linked", { shop, orderId, designId, reason: result.reason });
      continue;
    }
    // Integrity: the design must belong to the product that was bought.
    const productGid = item.product_id ? `gid://shopify/Product/${item.product_id}` : null;
    if (productGid && result.design.productId !== productGid) {
      log.warn("order.design_product_mismatch", { shop, orderId, designId, productGid, designProduct: result.design.productId });
    }
    await enqueue("render_design", shop, { designId }, { dedupeKey: `render:${designId}` });
    linked++;
  }
  if (linked || skipped) log.info("order.processed", { shop, orderId, linked, skipped });
  return { linked, skipped };
}

export async function processOrderCancelled(shop: string, order: OrderPayload) {
  const orderId = order.admin_graphql_api_id ?? (order.id ? `gid://shopify/Order/${order.id}` : null);
  if (!orderId) return 0;
  const designs = await db.design.findMany({ where: { shop, orderId }, select: { id: true } });
  for (const d of designs) await setDesignStatus(shop, d.id, "cancelled");
  return designs.length;
}
