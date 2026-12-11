/**
 * Development helper: places a test order for a saved design on the
 * development store (no payment, no customer emails) and follows it through
 * the app: orders/create webhook → design linked → print files → order metafield.
 *
 * Only runs against the dev store in .shopify/project.json. Needs `shopify app dev`
 * running with a working tunnel so Shopify can deliver the webhook.
 *
 *   npm run order:dev -- --design <designId>
 *   npm run order:dev -- --cancel <orderId>   (cancels a test order; checks orders/cancelled)
 */
import { PrismaClient } from "@prisma/client";
import { arg, devAdmin } from "./dev-admin";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(label: string, fn: () => Promise<T | null | undefined | false>, timeoutMs = 120_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await sleep(3000);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function cancel(db: PrismaClient, orderId: string) {
  const { gql } = await devAdmin(db);
  const id = orderId.startsWith("gid://") ? orderId : `gid://shopify/Order/${orderId}`;
  const order = (await gql(`query($id: ID!) { order(id: $id) { name test } }`, { id })) as { order: { name: string; test: boolean } | null };
  if (!order.order) throw new Error(`No order ${id}`);
  if (!order.order.test) throw new Error(`${order.order.name} is not a test order; refusing to cancel it.`);
  const res = (await gql(
    `mutation($id: ID!) { orderCancel(orderId: $id, reason: OTHER, refund: false, restock: true, notifyCustomer: false) { orderCancelUserErrors { message } } }`,
    { id },
  )) as { orderCancel: { orderCancelUserErrors: { message: string }[] } };
  const errors = res.orderCancel.orderCancelUserErrors;
  if (errors.length) throw new Error(errors.map((e) => e.message).join("; "));
  console.log(`Cancelling ${order.order.name}…`);
  const designs = await waitFor("the orders/cancelled webhook", async () => {
    const rows = await db.design.findMany({ where: { orderId: id }, select: { id: true, status: true } });
    return rows.length && rows.every((d) => d.status === "cancelled") ? rows : null;
  });
  console.log(`Webhook marked ${designs.length} design(s) cancelled: ${designs.map((d) => d.id).join(", ")}`);
}

async function main() {
  const db = new PrismaClient();
  const cancelId = arg("cancel");
  if (cancelId) {
    try {
      await cancel(db, cancelId);
    } finally {
      await db.$disconnect();
    }
    return;
  }
  const designId = arg("design");
  if (!designId) throw new Error("Pass --design <designId> or --cancel <orderId>");
  try {
    const { shop, gql } = await devAdmin(db);
    const design = await db.design.findFirst({ where: { id: designId, shop } });
    if (!design) throw new Error(`No design ${designId} for ${shop}`);
    if (!design.variantId) throw new Error("The design has no variant; save it from the product page first.");

    const created = (await gql(
      `mutation($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
        orderCreate(order: $order, options: $options) { order { id name } userErrors { field message } }
      }`,
      {
        order: {
          test: true,
          financialStatus: "PENDING",
          email: "typetees-dev-test@example.com",
          tags: ["typetees-dev-test"],
          lineItems: [
            {
              variantId: design.variantId,
              quantity: 1,
              properties: [
                { name: "Design", value: design.summary },
                { name: "_design_id", value: design.id },
              ],
            },
          ],
        },
        options: { sendReceipt: false, sendFulfillmentReceipt: false },
      },
    )) as { orderCreate: { order: { id: string; name: string } | null; userErrors: { field: string[]; message: string }[] } };
    const { order, userErrors } = created.orderCreate;
    if (!order) throw new Error(userErrors.map((e) => `${e.field?.join(".")}: ${e.message}`).join("; "));
    console.log(`Created test order ${order.name} (${order.id}).`);

    const linked = await waitFor("the orders/create webhook to link the design", async () => {
      const d = await db.design.findUnique({ where: { id: design.id } });
      return d?.orderId === order.id ? d : null;
    });
    console.log(`Webhook linked the design: status ${linked.status}, line ${linked.lineItemId}.`);

    const job = await waitFor("print files", async () => {
      const j = await db.job.findUnique({ where: { dedupeKey: `render:${design.id}` } });
      if (j?.status === "failed") throw new Error(`Render job failed: ${j.lastError}`);
      return j?.status === "done" ? j : null;
    });
    const files = await db.storedFile.findMany({ where: { designId: design.id }, select: { kind: true, area: true, width: true, height: true, bytes: true } });
    console.log(`Render job done after ${job.attempts} attempt(s). Files:`);
    for (const f of files) console.log(`  ${f.kind} ${f.area ?? ""} ${f.width ?? ""}x${f.height ?? ""} ${f.bytes} bytes`);

    const mf = await waitFor("the order metafield", async () => {
      const data = (await gql(`query($id: ID!) { order(id: $id) { metafield(namespace: "$app", key: "print_files") { value } } }`, { id: order.id })) as {
        order: { metafield: { value: string } | null };
      };
      return data.order.metafield?.value ?? null;
    });
    const parsed = JSON.parse(mf) as unknown;
    console.log(`Order metafield $app:print_files written (${mf.length} chars):`);
    console.log(JSON.stringify(parsed, (k, v) => (k === "url" && typeof v === "string" ? v.replace(/sig=[^&]+/, "sig=…") : v), 2).slice(0, 1500));
    console.log(`Shop: ${shop}. Cancel or archive ${order.name} in the admin when done.`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
