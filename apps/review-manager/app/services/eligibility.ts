// Review eligibility rules (TTRM-SPEC-001 2.1), as pure functions over an order
// snapshot read from Shopify. No I/O here, so every rule is unit-tested.
//
// Locked rules implemented:
//   paid in full, not cancelled, product present, not fully refunded, fulfilled.
// Rules checked elsewhere: email match + OTP (M2), duplicate review (M3, DB unique index).
//
// Interpretations (docs/decisions/0003-eligibility-interpretation.md, pending owner confirmation):
//   - "Paid in full" = displayFinancialStatus PAID or PARTIALLY_REFUNDED.
//     REFUNDED (whole order refunded) is treated as not eligible, even if no line items
//     were refunded, because money was returned for the order (fail closed).
//   - Fulfilled = at least one unit of the line item is in a fulfillment with status SUCCESS.
//     This is not proof of delivery (spec 2.1), and is not used as such.
//   - A product on several line items (variants) of one order is one review (spec 2.2).
//     It is fully refunded when refunded units >= ordered units across those line items,
//     and eligible when it is not fully refunded and at least one of its line items is eligible.

export type EligibilityStatus = "ELIGIBLE" | "NOT_PAID" | "CANCELLED" | "NOT_FULFILLED" | "FULLY_REFUNDED" | "NO_PRODUCT";

export interface LineItemSnapshot {
  id: string; // gid://shopify/LineItem/..
  productId: string | null; // gid://shopify/Product/.., null if the product was deleted
  title: string;
  imageUrl: string | null;
  quantity: number;
  fulfilledQuantity: number;
  refundedQuantity: number;
}

export interface OrderSnapshot {
  id: string; // gid://shopify/Order/..
  name: string; // "#1001"
  email: string | null; // as Shopify returns it; normalized by the caller before comparing
  financialStatus: string; // displayFinancialStatus
  cancelledAt: string | null;
  processedAt: string | null;
  customerFirstName: string | null;
  customerLastName: string | null;
  lineItems: LineItemSnapshot[];
}

const PAID_STATUSES = new Set(["PAID", "PARTIALLY_REFUNDED"]);

export function isPaidInFull(financialStatus: string): boolean {
  return PAID_STATUSES.has(financialStatus);
}

export function lineItemEligibility(order: Pick<OrderSnapshot, "financialStatus" | "cancelledAt">, item: LineItemSnapshot): EligibilityStatus {
  if (order.cancelledAt) return "CANCELLED";
  if (order.financialStatus === "REFUNDED") return "FULLY_REFUNDED";
  if (!isPaidInFull(order.financialStatus)) return "NOT_PAID";
  if (!item.productId) return "NO_PRODUCT";
  if (item.refundedQuantity >= item.quantity) return "FULLY_REFUNDED";
  if (item.fulfilledQuantity < 1) return "NOT_FULFILLED";
  return "ELIGIBLE";
}

export interface ProductEligibility {
  productId: string;
  title: string;
  imageUrl: string | null;
  /** The line item a review for this product is attached to (first eligible one). */
  lineItemId: string;
  status: EligibilityStatus;
}

/** Order of precedence when a product's line items disagree: the most specific reason wins. */
const REASON_ORDER: EligibilityStatus[] = ["CANCELLED", "NOT_PAID", "FULLY_REFUNDED", "NOT_FULFILLED", "NO_PRODUCT"];

export function productEligibility(order: OrderSnapshot): ProductEligibility[] {
  const byProduct = new Map<string, LineItemSnapshot[]>();
  for (const item of order.lineItems) {
    if (!item.productId) continue;
    const list = byProduct.get(item.productId) ?? [];
    list.push(item);
    byProduct.set(item.productId, list);
  }
  const result: ProductEligibility[] = [];
  for (const [productId, items] of byProduct) {
    const statuses = items.map((i) => lineItemEligibility(order, i));
    const ordered = items.reduce((n, i) => n + i.quantity, 0);
    const refunded = items.reduce((n, i) => n + i.refundedQuantity, 0);
    const eligibleIndex = statuses.indexOf("ELIGIBLE");
    let status: EligibilityStatus;
    if (refunded >= ordered && !order.cancelledAt && isPaidInFull(order.financialStatus)) status = "FULLY_REFUNDED";
    else if (eligibleIndex >= 0) status = "ELIGIBLE";
    else status = REASON_ORDER.find((r) => statuses.includes(r)) ?? "NOT_FULFILLED";
    const anchor = items[eligibleIndex >= 0 ? eligibleIndex : 0];
    result.push({ productId, title: anchor.title, imageUrl: anchor.imageUrl, lineItemId: anchor.id, status });
  }
  return result;
}
