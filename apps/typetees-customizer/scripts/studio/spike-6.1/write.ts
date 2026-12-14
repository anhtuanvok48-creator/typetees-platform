/* eslint-disable @typescript-eslint/no-explicit-any -- Phase 6.1 spike script: loosely typed GraphQL read-backs. */
// Phase 6.1 spike, part 2: writes to ONE throwaway DRAFT product on the dev store,
// created here and deleted at the end. Never touches any other product.
// Approved by Ryan 2026-12-13 (Phase 6.1 only). Never prints the access token.
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { devAdmin, type Gql } from "../../dev-admin";
import { readFileBytes } from "../../../app/models/files.server";

const DEV = "typetees-development.myshopify.com";
const HANDLE = `studio-spike-61-${Date.now()}`;
const log: { step: string; at: string; data?: unknown; error?: string }[] = [];
const rec = (step: string, data?: unknown) => {
  log.push({ step, at: new Date().toISOString(), data });
  console.log(`✓ ${step}`);
};

let createdId: string | null = null;
function assertOwn(id: string) {
  if (!createdId || id !== createdId) throw new Error(`Guard: refusing to touch ${id}; only the spike product ${createdId} may be changed.`);
}

const PRODUCT_READ = `id handle status updatedAt
  variants(first: 10) { nodes { id sku } }
  media(first: 20) { nodes { id alt status mediaContentType ... on MediaImage { image { url } } } }
  metafields(first: 10) { nodes { namespace key value } }`;

async function readProduct(gql: Gql, id: string) {
  const d = (await gql(`query($id: ID!) { product(id: $id) { ${PRODUCT_READ} } }`, { id })) as any;
  const p = d.product;
  return p && { ...p, variants: p.variants.nodes, media: p.media.nodes, metafields: p.metafields.nodes };
}

async function waitReady(gql: Gql, id: string, expect: number) {
  for (let i = 0; i < 40; i++) {
    const p = await readProduct(gql, id);
    const failed = p.media.find((m: any) => m.status === "FAILED");
    if (failed) throw new Error(`media FAILED: ${failed.id}`);
    if (p.media.length === expect && p.media.every((m: any) => m.status === "READY")) return p;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return readProduct(gql, id);
}

async function fileNode(gql: Gql, id: string) {
  try {
    const d = (await gql(`query($id: ID!) { node(id: $id) { id ... on MediaImage { fileStatus alt image { url } } } }`, { id })) as any;
    return { visible: Boolean(d.node), fileStatus: d.node?.fileStatus ?? null };
  } catch (e) {
    return { visible: null, error: String((e as Error).message).slice(0, 300) };
  }
}

async function filesQuery(gql: Gql, ids: string[]) {
  try {
    const q = ids.map((i) => `id:${i.split("/").pop()}`).join(" OR ");
    const d = (await gql(`query($q: String!) { files(first: 10, query: $q) { nodes { id fileStatus alt } } }`, { q })) as any;
    return { ok: true, nodes: d.files.nodes };
  } catch (e) {
    return { ok: false, error: String((e as Error).message).slice(0, 300) };
  }
}

async function stage(gql: Gql, files: { name: string; bytes: Buffer; mime: string }[]) {
  const d = (await gql(
    `mutation($input: [StagedUploadInput!]!) { stagedUploadsCreate(input: $input) { stagedTargets { url resourceUrl parameters { name value } } userErrors { message } } }`,
    { input: files.map((f) => ({ resource: "IMAGE", filename: f.name, mimeType: f.mime, httpMethod: "POST", fileSize: String(f.bytes.length) })) },
  )) as any;
  const r = d.stagedUploadsCreate;
  if (r.userErrors.length) throw new Error(r.userErrors.map((e: any) => e.message).join("; "));
  const urls: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const t = r.stagedTargets[i];
    const form = new FormData();
    for (const p of t.parameters) form.append(p.name, p.value);
    form.append("file", new Blob([new Uint8Array(files[i].bytes)], { type: files[i].mime }), files[i].name);
    const res = await fetch(t.url, { method: "POST", body: form });
    if (!res.ok) throw new Error(`upload ${files[i].name} failed: ${res.status}`);
    urls.push(t.resourceUrl); // staged-upload parameters (credentials) are never logged
  }
  return urls;
}

async function productSet(gql: Gql, input: Record<string, unknown>, id?: string) {
  if (id) assertOwn(id);
  const d = (await gql(
    `mutation($input: ProductSetInput!, $identifier: ProductSetIdentifiers) {
      productSet(synchronous: true, input: $input, identifier: $identifier) { product { id status updatedAt } userErrors { field message code } } }`,
    { input, identifier: id ? { id } : null },
  )) as any;
  const r = d.productSet;
  if (r.userErrors.length) throw new Error(`productSet: ${JSON.stringify(r.userErrors)}`);
  return r.product;
}

async function main() {
  const db = new PrismaClient();
  const { shop, gql } = await devAdmin(db);
  if (shop !== DEV) throw new Error(`Refusing: ${shop} is not the dev store`);
  rec("guard", { shop, handle: HANDLE });

  // Make sure the handle is free (we only create a brand-new product).
  const existing = (await gql(`query($h: String!) { productByIdentifier(identifier: { handle: $h }) { id } }`, { h: HANDLE })) as any;
  if (existing.productByIdentifier) throw new Error("Spike handle already exists; aborting");

  // Three local mockup renders (private storage) as test images.
  const rows = await db.generatedMockup.findMany({ where: { shop, status: "done" }, take: 3, orderBy: { createdAt: "asc" }, include: { file: true } });
  const imgs = await Promise.all(rows.map(async (r, i) => ({ name: `spike61-${"ABC"[i]}.jpg`, bytes: (await readFileBytes(r.file!))!, mime: r.file!.mimeType, sha: r.file!.sha256 })));
  const [urlA, urlB, urlC] = await stage(gql, imgs);
  rec("W1 stagedUploadsCreate (resource IMAGE) + upload x3", { shas: imgs.map((i) => i.sha.slice(0, 12)) });

  try {
    // W2: create the throwaway DRAFT with A, B, a marker metafield and 2 variants.
    const created = await productSet(gql, {
      title: "Studio spike 6.1 (throwaway, will be deleted)",
      handle: HANDLE,
      status: "DRAFT",
      vendor: "Typetees",
      tags: ["studio-spike", "do-not-publish"],
      productOptions: [{ name: "Color", values: [{ name: "White" }, { name: "Black" }] }],
      variants: [
        { optionValues: [{ optionName: "Color", name: "White" }], price: "1.00", sku: "TT-SPIKE61-WHITE", inventoryPolicy: "CONTINUE", inventoryItem: { tracked: false } },
        { optionValues: [{ optionName: "Color", name: "Black" }], price: "1.00", sku: "TT-SPIKE61-BLACK", inventoryPolicy: "CONTINUE", inventoryItem: { tracked: false } },
      ],
      metafields: [{ namespace: "$app", key: "studio", type: "json", value: JSON.stringify({ spike: "6.1", applicationId: "spike" }) }],
      files: [
        { originalSource: urlA, alt: "spike A", contentType: "IMAGE" },
        { originalSource: urlB, alt: "spike B", contentType: "IMAGE" },
      ],
    });
    createdId = created.id;
    const p1 = await waitReady(gql, createdId!, 2);
    const [A, B] = p1.media.map((m: any) => m.id);
    rec("W2 productSet create DRAFT with files + $app:studio metafield", { id: createdId, status: created.status, media: p1.media.map((m: any) => ({ id: m.id, alt: m.alt, status: m.status })), metafields: p1.metafields.map((m: any) => `${m.namespace}.${m.key}`), skus: p1.variants.map((v: any) => v.sku), updatedAt: p1.updatedAt });

    // W3: detach A by sending files [B (by id), C (new)].
    await productSet(gql, { files: [{ id: B }, { originalSource: urlC, alt: "spike C", contentType: "IMAGE" }] }, createdId!);
    const p2 = await waitReady(gql, createdId!, 2);
    const C = p2.media.find((m: any) => m.id !== B)?.id;
    rec("W3 productSet files=[B by id, C new]: is A detached, B kept?", {
      media: p2.media.map((m: any) => ({ id: m.id, alt: m.alt })),
      A_onProduct: p2.media.some((m: any) => m.id === A),
      B_keptSameId: p2.media.some((m: any) => m.id === B),
      A_asNode: await fileNode(gql, A),
      filesQuery_A: await filesQuery(gql, [A]),
      variantsAfter: p2.variants.map((v: any) => v.sku),
      metafieldsAfter: p2.metafields.map((m: any) => `${m.namespace}.${m.key}`),
    });

    // W4: re-attach A by id (Restore path), keep B and C, order A,B,C.
    let w4: unknown;
    try {
      await productSet(gql, { files: [{ id: A }, { id: B }, { id: C }] }, createdId!);
      const p3 = await waitReady(gql, createdId!, 3);
      w4 = { media: p3.media.map((m: any) => ({ id: m.id, alt: m.alt })), A_reattachedSameId: p3.media[0]?.id === A, order: p3.media.map((m: any) => (m.id === A ? "A" : m.id === B ? "B" : m.id === C ? "C" : "?")).join("") };
    } catch (e) {
      w4 = { error: String((e as Error).message).slice(0, 500), A_asNode: await fileNode(gql, A) };
    }
    rec("W4 productSet files=[A,B,C by id]: re-attach the detached file", w4);

    // W5: productUpdate(media:) with one new image — append or replace?
    const before = (await readProduct(gql, createdId!)).media.length;
    assertOwn(createdId!);
    const u = (await gql(
      `mutation($product: ProductUpdateInput!, $media: [CreateMediaInput!]) { productUpdate(product: $product, media: $media) { product { id } userErrors { field message } } }`,
      { product: { id: createdId }, media: [{ originalSource: urlA, alt: "spike A2 via productUpdate", mediaContentType: "IMAGE" }] },
    )) as any;
    const p4 = await waitReady(gql, createdId!, before + 1);
    rec("W5 productUpdate(media:[1 new]): append or replace?", { userErrors: u.productUpdate.userErrors, before, after: p4.media.length, alts: p4.media.map((m: any) => m.alt) });

    // W6: productSet without `files` and without `variants` (title only): are media/variants untouched?
    await productSet(gql, { title: "Studio spike 6.1 (throwaway, will be deleted) – edited" }, createdId!);
    const p5 = await readProduct(gql, createdId!);
    rec("W6 productSet title only: media and variants untouched?", { media: p5.media.length, skus: p5.variants.map((v: any) => v.sku), updatedAt: p5.updatedAt });

    // W7: metafieldsSet into $app (no TOML definition), then read back.
    assertOwn(createdId!);
    const mf = (await gql(
      `mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { metafields { namespace key } userErrors { field message code } } }`,
      { m: [{ ownerId: createdId, namespace: "$app", key: "studio", type: "json", value: JSON.stringify({ spike: "6.1", step: "W7" }) }] },
    )) as any;
    rec("W7 metafieldsSet $app:studio without a TOML definition", mf.metafieldsSet);

    // R: SKU lookup and order search on the spike product.
    const sku = (await gql(`{ productVariants(first: 5, query: "sku:'TT-SPIKE61-WHITE'") { nodes { id sku product { id } } } }`)) as any;
    const ord = (await gql(`query($q: String!) { orders(first: 1, query: $q) { nodes { id } } }`, { q: `product_id:${createdId!.split("/").pop()}` })) as any;
    rec("R SKU lookup + order search on spike product", { skuHits: sku.productVariants.nodes.length, orders: ord.orders.nodes.length });

    const finalMedia = (await readProduct(gql, createdId!)).media.map((m: any) => m.id);
    (globalThis as any).__media = { A, B, C, finalMedia };
  } finally {
    if (createdId) {
      assertOwn(createdId);
      const media = (globalThis as any).__media;
      const d = (await gql(`mutation($input: ProductDeleteInput!) { productDelete(input: $input, synchronous: true) { deletedProductId userErrors { field message } } }`, { input: { id: createdId } })) as any;
      const after = (await gql(`query($id: ID!) { product(id: $id) { id } }`, { id: createdId })) as any;
      const survivors: Record<string, unknown> = {};
      if (media) for (const [k, id] of Object.entries({ A: media.A, B: media.B, C: media.C })) survivors[k] = await fileNode(gql, id as string);
      rec("W9 productDelete (synchronous) + do the files survive?", { deleted: d.productDelete.deletedProductId, userErrors: d.productDelete.userErrors, productStillExists: Boolean(after.product), filesAfterDelete: survivors });
    }
    writeFileSync(process.argv[2] ?? "spike-write.json", JSON.stringify(log, null, 2));
    await db.$disconnect();
  }
}

main().catch((e) => {
  log.push({ step: "ERROR", at: new Date().toISOString(), error: String(e?.message ?? e).slice(0, 800) });
  writeFileSync(process.argv[2] ?? "spike-write.json", JSON.stringify(log, null, 2));
  console.error(String(e?.message ?? e));
  process.exit(1);
});
