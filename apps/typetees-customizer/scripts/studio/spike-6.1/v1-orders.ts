/* eslint-disable @typescript-eslint/no-explicit-any -- Phase 6.1 spike script: loosely typed GraphQL read-backs. */
// Spike V1 (approved by Ryan 2026-12-13): is a back-dated order (processedAt 90 days ago)
// visible to the app's read_orders token? Dev store only. Exactly one throwaway DRAFT
// product and one test order, both deleted at the end. Never touches any other record.
//   node v1.mjs <out.json> probe   → permission probe only (no writes)
//   node v1.mjs <out.json> run     → full spike
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { devAdmin, type Gql } from "../../dev-admin";

const DEV = "typetees-development.myshopify.com";
const out = process.argv[2] ?? "v1.json";
const mode = process.argv[3] ?? "probe";
const log: { step: string; at: string; data?: unknown }[] = [];
const rec = (step: string, data?: unknown) => {
  log.push({ step, at: new Date().toISOString(), data });
  console.log(`✓ ${step}`);
};
const save = () => writeFileSync(out, JSON.stringify(log, null, 2));
const safe = async <T>(f: () => Promise<T>) => {
  try {
    return { ok: true as const, data: await f() };
  } catch (e) {
    return { ok: false as const, error: String((e as Error).message).slice(0, 600) };
  }
};

let productId: string | null = null;
let orderId: string | null = null;

async function scanAll(gql: Gql) {
  const nodes: any[] = [];
  let after: string | null = null;
  for (;;) {
    const d = (await gql(
      `query($after: String) { orders(first: 250, after: $after, query: "status:any", sortKey: PROCESSED_AT) { nodes { id name createdAt processedAt sourceName test } pageInfo { hasNextPage endCursor } } }`,
      { after },
    )) as any;
    nodes.push(...d.orders.nodes);
    if (!d.orders.pageInfo.hasNextPage) break;
    after = d.orders.pageInfo.endCursor;
  }
  return nodes;
}

async function readBack(gql: Gql, label: string) {
  const all = await safe(() => scanAll(gql));
  const pid = productId!.split("/").pop();
  const byProduct = await safe(async () => ((await gql(`query($q: String!) { orders(first: 10, query: $q) { nodes { id name processedAt createdAt } } }`, { q: `product_id:${pid} status:any` })) as any).orders.nodes);
  const count = await safe(async () => ((await gql(`{ ordersCount(limit: null, query: "status:any") { count precision } }`)) as any).ordersCount);
  const direct = await safe(async () => ((await gql(`query($id: ID!) { order(id: $id) { id name createdAt processedAt test cancelledAt } }`, { id: orderId })) as any).order);
  rec(`${label}: read-back`, {
    unfiltered: all.ok ? { total: all.data.length, containsTestOrder: all.data.some((o: any) => o.id === orderId), testOrderRow: all.data.find((o: any) => o.id === orderId) ?? null, oldestProcessedAt: all.data[0]?.processedAt } : all,
    productIdSearch: byProduct.ok ? { hits: byProduct.data.length, rows: byProduct.data } : byProduct,
    ordersCount: count,
    directLookup: direct,
  });
}

async function main() {
  const db = new PrismaClient();
  const { shop, gql } = await devAdmin(db);
  if (shop !== DEV) throw new Error(`Refusing: ${shop} is not the dev store`);
  rec("guard", { shop, mode });

  // ---- Permission probe (no writes) ----
  const scopes = ((await gql(`{ currentAppInstallation { accessScopes { handle } } }`)) as any).currentAppInstallation.accessScopes.map((s: any) => s.handle);
  const staff = await safe(() => gql(`{ currentStaffMember { isShopOwner accountType active } }`));
  // orderDelete on an id that cannot exist: tells "permission denied" apart from "not found" without deleting anything.
  const probe = await safe(() => gql(`mutation { orderDelete(orderId: "gid://shopify/Order/1") { deletedId userErrors { field message code } } }`));
  const inputFields = ((await gql(`{ __type(name: "OrderCreateOrderInput") { inputFields { name } } }`)) as any).__type?.inputFields.map((f: any) => f.name);
  const optFields = ((await gql(`{ __type(name: "OrderCreateOptionsInput") { inputFields { name } } }`)) as any).__type?.inputFields.map((f: any) => f.name);
  rec("P permission probe", { scopes, currentStaffMember: staff, orderDeleteProbe: probe, orderCreateInput: inputFields, orderCreateOptions: optFields });
  const probeText = JSON.stringify(probe);
  const deleteAllowed = probe.ok && !/ACCESS_DENIED|access denied|not have permission|permission/i.test(probeText);
  if (mode !== "run") return void (save(), await db.$disconnect());
  if (!deleteAllowed) throw new Error("orderDelete permission not established; not creating the test order");

  const baseline = (await scanAll(gql)).length;
  rec("B baseline", { ordersVisible: baseline });

  // ---- W1 throwaway DRAFT product ----
  const handle = `studio-v1-${Date.now()}`;
  const p = (await gql(
    `mutation($input: ProductSetInput!) { productSet(synchronous: true, input: $input) { product { id handle status variants(first: 1) { nodes { id sku } } } userErrors { field message } } }`,
    { input: { title: "Studio V1 order-window spike (throwaway, will be deleted)", handle, status: "DRAFT", tags: ["studio-spike", "do-not-publish"], productOptions: [{ name: "Title", values: [{ name: "Default Title" }] }], variants: [{ optionValues: [{ optionName: "Title", name: "Default Title" }], price: "1.00", sku: "TT-SPIKE-V1", inventoryPolicy: "CONTINUE", inventoryItem: { tracked: false } }] } },
  )) as any;
  if (p.productSet.userErrors.length) throw new Error(JSON.stringify(p.productSet.userErrors));
  productId = p.productSet.product.id;
  const variantId = p.productSet.product.variants.nodes[0].id;
  rec("W1 productSet DRAFT", { productId, handle, variantId });

  try {
    // ---- W2 one back-dated test order ----
    const processedAt = new Date(Date.now() - 90 * 864e5).toISOString().replace(/\.\d{3}Z$/, "Z");
    const o = (await gql(
      `mutation($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) { orderCreate(order: $order, options: $options) { order { id name createdAt processedAt test } userErrors { field message code } } }`,
      {
        order: { processedAt, test: true, currency: "VND", financialStatus: "PENDING", note: "Studio V1 spike test order; will be deleted", tags: ["studio-spike"], lineItems: [{ variantId, quantity: 1 }] },
        options: { inventoryBehaviour: "BYPASS", sendReceipt: false, sendFulfillmentReceipt: false },
      },
    )) as any;
    if (o.orderCreate.userErrors.length) throw new Error(`orderCreate: ${JSON.stringify(o.orderCreate.userErrors)}`);
    orderId = o.orderCreate.order.id;
    rec("W2 orderCreate (processedAt −90 days)", { requestedProcessedAt: processedAt, order: o.orderCreate.order });

    await new Promise((r) => setTimeout(r, 5000)); // let search indexing catch up
    await readBack(gql, "R1 (after 5 s)");
    await new Promise((r) => setTimeout(r, 25000));
    await readBack(gql, "R2 (after 30 s)");
  } finally {
    // ---- W3 delete the order, verify ----
    if (orderId) {
      const d = await safe(() => gql(`mutation($id: ID!) { orderDelete(orderId: $id) { deletedId userErrors { field message code } } }`, { id: orderId }));
      await new Promise((r) => setTimeout(r, 3000));
      const after = await safe(async () => ((await gql(`query($id: ID!) { order(id: $id) { id name } }`, { id: orderId })) as any).order);
      const visible = await safe(async () => (await scanAll(gql)).some((x: any) => x.id === orderId));
      const orderGone = d.ok && (d.data as any).orderDelete.deletedId === orderId && after.ok && after.data === null && visible.ok && visible.data === false;
      rec("W3 orderDelete + verify", { orderId, deleteResult: d, directLookupAfter: after, stillInUnfilteredScan: visible, orderGone });
      if (!orderGone) {
        rec("STOP: test order NOT confirmed deleted; product kept so the order stays traceable. Needs manual cleanup by a store admin.", { orderId, productId });
        productId = null;
      }
    }
    // ---- W4 delete the throwaway product ----
    if (productId) {
      const d = (await gql(`mutation($input: ProductDeleteInput!) { productDelete(input: $input, synchronous: true) { deletedProductId userErrors { field message } } }`, { input: { id: productId } })) as any;
      const after = (await gql(`query($id: ID!) { product(id: $id) { id } }`, { id: productId })) as any;
      rec("W4 productDelete + verify", { deleted: d.productDelete.deletedProductId, userErrors: d.productDelete.userErrors, productGone: after.product === null });
    }
    const final = await safe(async () => ({ visibleOrders: (await scanAll(gql)).length, ordersCount: ((await gql(`{ ordersCount(limit: null, query: "status:any") { count precision } }`)) as any).ordersCount }));
    rec("F final state", final);
    save();
    await db.$disconnect();
  }
}

main().catch((e) => {
  log.push({ step: "ERROR", at: new Date().toISOString(), data: String(e?.message ?? e).slice(0, 800) });
  save();
  console.error(String(e?.message ?? e));
  process.exit(1);
});
