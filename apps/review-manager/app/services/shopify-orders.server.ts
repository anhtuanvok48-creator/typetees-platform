// Reads orders from Shopify and turns them into OrderSnapshot (eligibility.ts).
// Shopify is the source of truth for orders (spec 6.2); this module never writes.

import type { LineItemSnapshot, OrderSnapshot } from "./eligibility";
import { gql, ShopifyError, type AdminGraphql } from "./shopify-admin.server";
import { normalizeOrderName } from "../lib/ids";

const MAX_LINE_ITEMS = 100;

// Field list kept to what eligibility and display need (spec 9.2: collect only necessary data).
// customer / billingAddress names and email are protected customer data (Level 2).
const ORDER_FIELDS = /* GraphQL */ `
  id
  name
  email
  displayFinancialStatus
  cancelledAt
  processedAt
  customer { firstName lastName }
  billingAddress { firstName lastName }
  lineItems(first: ${MAX_LINE_ITEMS}) {
    pageInfo { hasNextPage }
    nodes {
      id
      name
      quantity
      product { id }
      image { url(transform: { maxWidth: 200, maxHeight: 200 }) }
    }
  }
  fulfillments(first: 50) {
    status
    fulfillmentLineItems(first: ${MAX_LINE_ITEMS}) {
      pageInfo { hasNextPage }
      nodes { quantity lineItem { id } }
    }
  }
  refunds(first: 50) {
    refundLineItems(first: ${MAX_LINE_ITEMS}) {
      pageInfo { hasNextPage }
      nodes { quantity lineItem { id } }
    }
  }
`;

export const ORDER_BY_ID = /* GraphQL */ `
  query ReviewOrderById($id: ID!) {
    order(id: $id) { ${ORDER_FIELDS} }
  }
`;

export const ORDER_BY_NAME = /* GraphQL */ `
  query ReviewOrderByName($query: String!) {
    orders(first: 2, query: $query) { nodes { ${ORDER_FIELDS} } }
  }
`;

interface Conn<T> {
  pageInfo?: { hasNextPage?: boolean };
  nodes?: T[];
}

export interface RawOrder {
  id: string;
  name: string;
  email: string | null;
  displayFinancialStatus: string | null;
  cancelledAt: string | null;
  processedAt: string | null;
  customer: { firstName: string | null; lastName: string | null } | null;
  billingAddress: { firstName: string | null; lastName: string | null } | null;
  lineItems: Conn<{ id: string; name: string; quantity: number; product: { id: string } | null; image: { url: string } | null }>;
  fulfillments: { status: string; fulfillmentLineItems: Conn<{ quantity: number; lineItem: { id: string } }> }[];
  refunds: { refundLineItems: Conn<{ quantity: number; lineItem: { id: string } }> }[];
}

function truncated(conn: Conn<unknown> | undefined) {
  return Boolean(conn?.pageInfo?.hasNextPage);
}

/** Maps Shopify's order to a snapshot. Throws (fail closed) when the data is incomplete. */
export function toSnapshot(raw: RawOrder): OrderSnapshot {
  if (truncated(raw.lineItems) || raw.fulfillments.some((f) => truncated(f.fulfillmentLineItems)) || raw.refunds.some((r) => truncated(r.refundLineItems))) {
    // Never decide eligibility on a partial order.
    throw new ShopifyError("invalid", `order ${raw.id} has more line items than the app reads (${MAX_LINE_ITEMS})`);
  }
  const fulfilled = new Map<string, number>();
  for (const f of raw.fulfillments) {
    if (f.status !== "SUCCESS") continue;
    for (const n of f.fulfillmentLineItems.nodes ?? []) fulfilled.set(n.lineItem.id, (fulfilled.get(n.lineItem.id) ?? 0) + n.quantity);
  }
  const refunded = new Map<string, number>();
  for (const r of raw.refunds) {
    for (const n of r.refundLineItems.nodes ?? []) refunded.set(n.lineItem.id, (refunded.get(n.lineItem.id) ?? 0) + n.quantity);
  }
  const lineItems: LineItemSnapshot[] = (raw.lineItems.nodes ?? []).map((li) => ({
    id: li.id,
    productId: li.product?.id ?? null,
    title: li.name,
    imageUrl: li.image?.url ?? null,
    quantity: li.quantity,
    fulfilledQuantity: Math.min(fulfilled.get(li.id) ?? 0, li.quantity),
    refundedQuantity: Math.min(refunded.get(li.id) ?? 0, li.quantity),
  }));
  // Name source (decision 0003): the order's customer, else the billing address.
  const person = raw.customer?.firstName || raw.customer?.lastName ? raw.customer : raw.billingAddress;
  const first = person?.firstName ?? null;
  const last = person?.lastName ?? null;
  return {
    id: raw.id,
    name: raw.name,
    email: raw.email,
    financialStatus: raw.displayFinancialStatus ?? "UNKNOWN",
    cancelledAt: raw.cancelledAt,
    processedAt: raw.processedAt,
    customerFirstName: first,
    customerLastName: last,
    lineItems,
  };
}

export async function fetchOrderById(graphql: AdminGraphql, orderGid: string): Promise<OrderSnapshot | null> {
  const data = await gql<{ order: RawOrder | null }>(graphql, ORDER_BY_ID, { id: orderGid });
  return data.order ? toSnapshot(data.order) : null;
}

/**
 * Finds an order by the number the customer typed. Returns null unless exactly one
 * order has that exact name (Shopify's search is fuzzy, so the name is re-checked).
 */
export async function fetchOrderByName(graphql: AdminGraphql, typed: unknown): Promise<OrderSnapshot | null> {
  const name = normalizeOrderName(typed);
  if (!name) return null;
  const data = await gql<{ orders: { nodes: RawOrder[] } }>(graphql, ORDER_BY_NAME, { query: `name:"${name.replace(/"/g, "")}"` });
  const exact = data.orders.nodes.filter((o) => o.name === name);
  return exact.length === 1 ? toSnapshot(exact[0]) : null;
}
