// Permission check (spec 8.2, M1 acceptance: "missing permissions are detected and documented").
// Asks Shopify what the app was actually granted, and probes protected customer data
// with one real order read. Nothing is assumed.

import { gql, ShopifyError, type AdminGraphql } from "./shopify-admin.server";

// read_customers: Shopify requires it to read order.customer (the display name source, decision 0003).
export const REQUIRED_SCOPES = ["read_customers", "read_orders", "read_products", "write_app_proxy"] as const;
export const OPTIONAL_SCOPES = ["read_all_orders", "write_products"] as const;

const SCOPES_QUERY = /* GraphQL */ `
  query ReviewAppScopes { currentAppInstallation { accessScopes { handle } } }
`;

// Smallest read that touches Level 2 protected fields (email + name).
const PROTECTED_PROBE = /* GraphQL */ `
  query ReviewProtectedProbe { orders(first: 1, sortKey: CREATED_AT, reverse: true) { nodes { id email customer { firstName } } } }
`;

export interface PermissionReport {
  granted: string[];
  missingRequired: string[];
  missingOptional: string[];
  protectedData: "granted" | "not_granted" | "no_orders_to_test" | "unknown";
  protectedDataDetail?: string;
}

/** read_orders is implied by write_orders etc.; Shopify lists the write scope only. */
function has(granted: Set<string>, scope: string) {
  if (granted.has(scope)) return true;
  const m = /^read_(.+)$/.exec(scope);
  return Boolean(m && granted.has(`write_${m[1]}`));
}

export async function checkPermissions(graphql: AdminGraphql): Promise<PermissionReport> {
  const data = await gql<{ currentAppInstallation: { accessScopes: { handle: string }[] } }>(graphql, SCOPES_QUERY);
  const granted = new Set(data.currentAppInstallation.accessScopes.map((s) => s.handle));
  const report: PermissionReport = {
    granted: [...granted].sort(),
    missingRequired: REQUIRED_SCOPES.filter((s) => !has(granted, s)),
    missingOptional: OPTIONAL_SCOPES.filter((s) => !has(granted, s)),
    protectedData: "unknown",
  };
  if (!has(granted, "read_orders")) return report;
  try {
    const probe = await gql<{ orders: { nodes: { id: string; email: string | null; customer: { firstName: string | null } | null }[] } }>(graphql, PROTECTED_PROBE);
    const o = probe.orders.nodes[0];
    if (!o) report.protectedData = "no_orders_to_test";
    // A redacted field comes back null; an order with neither email nor customer can't prove access either way.
    else if (o.email) report.protectedData = "granted";
    else {
      report.protectedData = "unknown";
      report.protectedDataDetail = "Latest order has no email; place a test order with an email and check again.";
    }
  } catch (err) {
    if (err instanceof ShopifyError && err.kind === "protected_data") {
      report.protectedData = "not_granted";
      report.protectedDataDetail = "Enable protected customer data (Level 1 + email and name) in the Dev Dashboard.";
    } else if (err instanceof ShopifyError && err.kind === "access_denied") {
      report.protectedData = "not_granted";
      report.protectedDataDetail = err.message;
    } else throw err;
  }
  return report;
}
