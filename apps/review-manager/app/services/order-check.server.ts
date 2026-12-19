import { ShopifyError, type AdminGraphql } from "./shopify-admin.server";
import { fetchOrderByName } from "./shopify-orders.server";
import { productEligibility } from "./eligibility";
import { displayName } from "../lib/display-name";

/** Live acceptance aid: reads one order from Shopify (read-only, nothing stored) and shows how the rules see it. */
export async function checkOrder(graphql: AdminGraphql, orderNumber: unknown) {
  try {
    const order = await fetchOrderByName(graphql, orderNumber);
    if (!order) return { ok: false as const, error: "No order with exactly that number." };
    return {
      ok: true as const,
      order: {
        id: order.id,
        name: order.name,
        financialStatus: order.financialStatus,
        cancelled: Boolean(order.cancelledAt),
        // Whether Shopify returned the protected fields, not their values.
        emailReturned: Boolean(order.email),
        nameReturned: Boolean(order.customerFirstName || order.customerLastName),
        publicName: displayName(order.customerFirstName, order.customerLastName),
        lineItems: order.lineItems.map((li) => ({ id: li.id, productId: li.productId, title: li.title, quantity: li.quantity, fulfilled: li.fulfilledQuantity, refunded: li.refundedQuantity })),
        products: productEligibility(order).map((p) => ({ productId: p.productId, title: p.title, status: p.status })),
      },
    };
  } catch (err) {
    return { ok: false as const, error: err instanceof ShopifyError ? `${err.kind}: ${err.message}` : "Could not reach Shopify." };
  }
}
