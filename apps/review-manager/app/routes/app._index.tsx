import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { enqueue } from "../models/jobs.server";
import { checkPermissions, type PermissionReport } from "../services/permissions.server";
import { ShopifyError, type AdminGraphql } from "../services/shopify-admin.server";
import { checkOrder } from "../services/order-check.server";
import { readDevOutbox, selectedTransportName } from "../services/email/transport.server";

function maskEmail(e: string) {
  const [u, d] = e.split("@");
  return `${(u ?? "").slice(0, 1)}***@${d ?? ""}`;
}

// M1 admin page: what Shopify granted, and what has been synced. The review
// dashboard (spec 4.1) replaces this as the home page in M4.

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  let permissions: PermissionReport | null = null;
  let permissionError: string | null = null;
  try {
    permissions = await checkPermissions(admin.graphql as unknown as AdminGraphql);
  } catch (err) {
    permissionError = err instanceof ShopifyError ? `${err.kind}: ${err.message}` : "Could not reach Shopify.";
  }
  const [products, orders, orderItems, webhooks, failedWebhooks, deadJobs] = await Promise.all([
    db.product.count(),
    db.order.count(),
    db.orderItem.count(),
    db.webhookEvent.count(),
    db.webhookEvent.count({ where: { status: "FAILED" } }),
    db.job.count({ where: { status: "dead" } }),
  ]);
  const emailTransport = selectedTransportName();
  // Dev service only (ALLOW_DEV_OUTBOX): codes shown here so the flow can be tested before Resend exists.
  const outbox = (await readDevOutbox()).map((m) => ({ at: m.at, to: maskEmail(m.to), subject: m.subject, text: m.text }));
  return { permissions, permissionError, emailTransport, outbox, counts: { products, orders, orderItems, webhooks, failedWebhooks, deadJobs } };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const form = await request.formData();
  if (form.get("intent") === "backfill_products") {
    await enqueue("backfill_products", session.shop, {}, { dedupeKey: "backfill_products" });
    return { queued: true };
  }
  if (form.get("intent") === "check_order") {
    return { intent: "check_order" as const, result: await checkOrder(admin.graphql as unknown as AdminGraphql, form.get("orderNumber")) };
  }
  return { queued: false };
};

export default function SetupPage() {
  const data = useLoaderData<typeof loader>();
  const { permissions, permissionError, counts } = data;
  const fetcher = useFetcher<typeof action>();
  const check = useFetcher<typeof action>();
  const checked = check.data && "intent" in check.data && check.data.intent === "check_order" ? check.data.result : null;
  return (
    <s-page heading="Typetees Review Manager">
      <s-section heading="Shopify permissions">
        {permissionError && <s-banner tone="critical">{permissionError}</s-banner>}
        {permissions && (
          <s-stack gap="base">
            <s-paragraph>Granted: {permissions.granted.join(", ") || "none"}</s-paragraph>
            {permissions.missingRequired.length > 0 ? (
              <s-banner tone="critical">Missing required scopes: {permissions.missingRequired.join(", ")}</s-banner>
            ) : (
              <s-banner tone="success">All required scopes are granted.</s-banner>
            )}
            {permissions.missingOptional.length > 0 && (
              <s-paragraph>Not granted (optional, owner decision): {permissions.missingOptional.join(", ")}</s-paragraph>
            )}
            <s-paragraph>
              Protected customer data: <strong>{permissions.protectedData}</strong>
              {permissions.protectedDataDetail ? ` (${permissions.protectedDataDetail})` : ""}
            </s-paragraph>
          </s-stack>
        )}
      </s-section>
      <s-section heading="Sync">
        <s-paragraph>
          Products: {counts.products} · Orders: {counts.orders} · Order line items: {counts.orderItems} · Webhook deliveries: {counts.webhooks} (failed:{" "}
          {counts.failedWebhooks}) · Dead jobs: {counts.deadJobs}
        </s-paragraph>
        <fetcher.Form method="post">
          <input type="hidden" name="intent" value="backfill_products" />
          <s-button type="submit" loading={fetcher.state !== "idle" || undefined}>
            Import all products from Shopify
          </s-button>
        </fetcher.Form>
        {fetcher.data && "queued" in fetcher.data && fetcher.data.queued && <s-paragraph>Import queued.</s-paragraph>}
      </s-section>
      <s-section heading="Order read check (read-only)">
        <check.Form method="post">
          <input type="hidden" name="intent" value="check_order" />
          <s-stack gap="base">
            <s-text-field label="Order number" name="orderNumber" placeholder="#1001" />
            <s-button type="submit" loading={check.state !== "idle" || undefined}>
              Read order from Shopify
            </s-button>
          </s-stack>
        </check.Form>
        {checked && !checked.ok && <s-banner tone="critical">{checked.error}</s-banner>}
        {checked && checked.ok && <pre style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{JSON.stringify(checked.order, null, 2)}</pre>}
      </s-section>
      <s-section heading="Email">
        <s-paragraph>
          Transport: <strong>{data.emailTransport}</strong>
          {data.emailTransport === "none" && " (no emails are sent until RESEND_API_KEY is set)"}
        </s-paragraph>
        {data.emailTransport === "dev_outbox" && (
          <s-stack gap="base">
            <s-paragraph>Dev outbox (test only, newest first). Not available in production.</s-paragraph>
            {data.outbox.length === 0 && <s-paragraph>No messages yet.</s-paragraph>}
            {data.outbox.map((m) => (
              <s-box key={m.at + m.subject} padding="base" borderWidth="base" borderRadius="base">
                <s-text type="strong">{m.subject}</s-text> · {m.to} · {new Date(m.at).toLocaleString()}
                <pre style={{ whiteSpace: "pre-wrap", fontSize: 12, margin: 0 }}>{m.text}</pre>
              </s-box>
            ))}
          </s-stack>
        )}
      </s-section>
    </s-page>
  );
}
