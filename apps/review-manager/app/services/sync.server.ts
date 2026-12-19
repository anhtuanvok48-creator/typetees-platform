// Writes Shopify order and product data into the review database (spec 6.3, 7.1, 8.4).
// Every write is an upsert keyed by the Shopify GID, so running the same sync twice
// (duplicate webhook, retry, backfill) gives the same rows.

import db from "../db.server";
import { emailHash, normalizeEmail } from "../lib/crypto.server";
import { lineItemEligibility, type OrderSnapshot } from "./eligibility";
import type { ProductSnapshot } from "./shopify-products.server";

export async function upsertOrder(order: OrderSnapshot, now = new Date()) {
  const email = normalizeEmail(order.email);
  const data = {
    shopifyOrderName: order.name,
    emailHash: email ? emailHash(email) : null,
    financialStatus: order.financialStatus,
    cancelledAt: order.cancelledAt ? new Date(order.cancelledAt) : null,
    processedAt: order.processedAt ? new Date(order.processedAt) : null,
    lastSyncedAt: now,
  };
  const seen = order.lineItems.map((li) => li.id);
  await db.$transaction([
    db.order.upsert({ where: { shopifyOrderId: order.id }, create: { shopifyOrderId: order.id, ...data }, update: data }),
    ...order.lineItems.map((li) => {
      const row = {
        shopifyOrderId: order.id,
        shopifyProductId: li.productId,
        productTitle: li.title.slice(0, 500),
        quantity: li.quantity,
        fulfilledQuantity: li.fulfilledQuantity,
        refundedQuantity: li.refundedQuantity,
        eligibilityStatus: lineItemEligibility(order, li),
      };
      return db.orderItem.upsert({ where: { shopifyOrderLineItemId: li.id }, create: { shopifyOrderLineItemId: li.id, ...row }, update: row });
    }),
    // Line items Shopify no longer lists (order edits) are removed from the local copy.
    db.orderItem.deleteMany({ where: { shopifyOrderId: order.id, shopifyOrderLineItemId: { notIn: seen } } }),
  ]);
}

export async function upsertProduct(p: ProductSnapshot, now = new Date()) {
  const data = { title: p.title.slice(0, 500), handle: p.handle, imageUrl: p.imageUrl, productStatus: p.status, lastSyncedAt: now };
  await db.product.upsert({ where: { shopifyProductId: p.id }, create: { shopifyProductId: p.id, ...data }, update: data });
}

/**
 * A product deleted in Shopify: keep the row and all its reviews (spec 8.4, 9.3),
 * mark it DELETED so the storefront never shows its reviews.
 */
export async function markProductDeleted(productGid: string, now = new Date()) {
  await db.product.upsert({
    where: { shopifyProductId: productGid },
    create: { shopifyProductId: productGid, title: "(deleted product)", handle: "", productStatus: "DELETED", lastSyncedAt: now },
    update: { productStatus: "DELETED", lastSyncedAt: now },
  });
}
