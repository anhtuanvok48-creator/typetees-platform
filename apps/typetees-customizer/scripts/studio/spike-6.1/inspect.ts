/* eslint-disable @typescript-eslint/no-explicit-any -- Phase 6.1 spike script: loosely typed GraphQL read-backs. */
// Phase 6.1 spike, part 1: READ-ONLY. No mutations in this file.
// Dev store only (devAdmin reads .shopify/project.json and refuses anything else).
// Output: JSON to stdout. Never prints the access token.
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { devAdmin } from "../../dev-admin";

const DEV = "typetees-development.myshopify.com";
const MUG_ID = "gid://shopify/Product/15626739679604";

async function safe<T>(label: string, f: () => Promise<T>) {
  try {
    return { ok: true as const, value: await f() };
  } catch (e) {
    return { ok: false as const, label, error: String((e as Error).message).slice(0, 600) };
  }
}

async function main() {
  const db = new PrismaClient();
  const { shop, gql } = await devAdmin(db);
  if (shop !== DEV) throw new Error(`Refusing: ${shop} is not the dev store`);
  const out: Record<string, unknown> = { shop, at: new Date().toISOString() };

  out.scopes = await safe("scopes", async () => {
    const d = (await gql(`{ currentAppInstallation { accessScopes { handle } } shop { createdAt ianaTimezone } }`)) as any;
    return { scopes: d.currentAppInstallation.accessScopes.map((s: any) => s.handle), shopCreatedAt: d.shop.createdAt };
  });

  const typeFields = async (name: string) => {
    const d = (await gql(`query($n: String!) { __type(name: $n) { name inputFields { name type { name kind ofType { name kind ofType { name } } } } fields { name } } }`, { n: name })) as any;
    const t = d.__type;
    if (!t) return null;
    return (t.inputFields ?? t.fields ?? []).map((f: any) => f.name);
  };
  out.schema = await safe("schema", async () => ({
    FileSetInput: await typeFields("FileSetInput"),
    ProductSetInput: await typeFields("ProductSetInput"),
    CreateMediaInput: await typeFields("CreateMediaInput"),
    ProductUpdateInput: await typeFields("ProductUpdateInput"),
    FileUpdateInput: await typeFields("FileUpdateInput"),
    StagedUploadInput: await typeFields("StagedUploadInput"),
    StagedUploadTargetGenerateUploadResource: ((await gql(`{ __type(name: "StagedUploadTargetGenerateUploadResource") { enumValues { name } } }`)) as any).__type?.enumValues?.map((e: any) => e.name),
    mutationsWithMedia: (((await gql(`{ __schema { mutationType { fields { name isDeprecated } } } }`)) as any).__schema.mutationType.fields as any[])
      .filter((f) => /media|^file|productSet|productUpdate$|productDelete$|productReorderMedia|productVariantDetachMedia|productVariantAppendMedia/i.test(f.name))
      .map((f) => `${f.name}${f.isDeprecated ? " (deprecated)" : ""}`),
  }));

  // Orders reach: count and oldest/newest visible with the current scopes.
  out.orders = await safe("orders", async () => {
    const oldest = (await gql(`{ orders(first: 1, sortKey: CREATED_AT) { nodes { name createdAt } } }`)) as any;
    const newest = (await gql(`{ orders(first: 1, sortKey: CREATED_AT, reverse: true) { nodes { name createdAt } } }`)) as any;
    const count = (await gql(`{ ordersCount(limit: null) { count precision } }`)) as any;
    return { oldestVisible: oldest.orders.nodes[0] ?? null, newestVisible: newest.orders.nodes[0] ?? null, count: count.ordersCount };
  });

  // Mug: full read-only snapshot (what a pre-adoption backup would contain).
  out.mug = await safe("mug", async () => {
    const d = (await gql(
      `query($id: ID!) { product(id: $id) {
        id handle title status vendor productType tags createdAt updatedAt descriptionHtml totalInventory
        options { name position values }
        variants(first: 100) { nodes { id title sku barcode price compareAtPrice inventoryPolicy taxable
          selectedOptions { name value } image { id }
          inventoryItem { id tracked requiresShipping unitCost { amount currencyCode } measurement { weight { value unit } } } } }
        media(first: 50) { nodes { id alt mediaContentType status ... on MediaImage { image { url width height } } } }
        metafields(first: 50) { nodes { namespace key type value updatedAt } }
      } }`,
      { id: MUG_ID },
    )) as any;
    const p = d.product;
    if (!p) return null;
    return {
      ...p,
      variants: p.variants.nodes,
      media: p.media.nodes,
      metafields: p.metafields.nodes.map((m: any) => ({ ...m, valueBytes: m.value.length, value: m.value.length > 400 ? `${m.value.slice(0, 400)}…` : m.value })),
    };
  });

  // Order search for the mug: by SKU and by product id, to see which filters work.
  const mugSkus = out.mug && (out.mug as any).ok ? ((out.mug as any).value?.variants ?? []).map((v: any) => v.sku) : [];
  out.mugOrders = await safe("mugOrders", async () => {
    const res: Record<string, unknown> = {};
    for (const sku of mugSkus) {
      const d = (await gql(`query($q: String!) { orders(first: 5, query: $q) { nodes { name createdAt } pageInfo { hasNextPage } } }`, { q: `sku:'${sku}'` })) as any;
      res[`sku:${sku}`] = d.orders;
    }
    const byProduct = (await gql(`query($q: String!) { orders(first: 5, query: $q) { nodes { name createdAt } pageInfo { hasNextPage } } }`, { q: `product_id:15626739679604` })) as any;
    res["product_id"] = byProduct.orders;
    // Control: an existing order product (The Complete Snowboard) should be found by product_id if the filter works.
    const control = (await gql(`query($q: String!) { orders(first: 5, query: $q) { nodes { name createdAt } } }`, { q: `product_id:15622299976052` })) as any;
    res["control_product_id_snowboard"] = control.orders;
    return res;
  });

  // SKU uniqueness query shape.
  out.skuLookup = await safe("skuLookup", async () => {
    const res: Record<string, unknown> = {};
    for (const sku of mugSkus) {
      const d = (await gql(`query($q: String!) { productVariants(first: 5, query: $q) { nodes { id sku product { id title } } } }`, { q: `sku:'${sku}'` })) as any;
      res[sku] = d.productVariants.nodes;
    }
    return res;
  });

  // Local DB side of the mug.
  out.mugLocal = await safe("mugLocal", async () => {
    const t = await db.customizerTemplate.findUnique({ where: { shop_productId: { shop, productId: MUG_ID } }, include: { _count: { select: { designs: true } } } });
    return t ? { id: t.id, enabled: t.enabled, artworkVersionId: t.artworkVersionId, designs: t._count.designs, configBytes: t.config.length, updatedAt: t.updatedAt } : null;
  });

  await db.$disconnect();
  const file = process.argv[2];
  if (file) writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => {
  console.error(String(e?.message ?? e));
  process.exit(1);
});
