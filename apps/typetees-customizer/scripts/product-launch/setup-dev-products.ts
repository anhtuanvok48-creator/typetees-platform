/**
 * Creates (or updates) the six launch products on the DEVELOPMENT store as
 * DRAFTS, with the locked artwork, mockups, variants, supplier cost and the
 * customizer template. It never publishes and never touches another store.
 *
 *   npm run launch:dev               create or update
 *   npm run launch:dev -- --dry-run  print the plan only
 *
 * Idempotent: products are matched by handle, so running it again updates the
 * same products instead of creating duplicates. Images are uploaded only when
 * a file with the same alt text (which carries the file hash) is missing.
 *
 * Artwork hosting: the customizer only downloads artwork from the Shopify CDN.
 * The app has no `write_files` scope, so the print masters are attached to one
 * internal draft product ("artwork library") instead of the Files section.
 * That keeps them off the launch products' galleries. On production, prefer
 * Files (needs `write_files`) — see docs/product-launch/PRODUCT_LAUNCH_STATUS.md.
 */
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { toStorefrontConfig } from "../../app/customizer/schema";
import { devAdmin, type Gql } from "../dev-admin";
import { PRODUCTS, templateFor, type LaunchProduct } from "./catalog";

const DEV_SHOP = "typetees-development.myshopify.com";
const ROOT = path.resolve(process.cwd(), "../..");
const DESIGN = path.join(ROOT, "docs/product-launch/design");
const LIBRARY_HANDLE = "typetees-launch-artwork-library";
const DRY = process.argv.includes("--dry-run");

type Manifest = {
  products: Record<string, { dir: string; zoneArea: string; stageBox: { x: number; y: number; width: number; height: number }; areas: Record<string, { file: string; sha256: string }>; previews: string[]; mockup: string }>;
};
const manifest = JSON.parse(readFileSync(path.join(DESIGN, "manifest.json"), "utf8")) as Manifest;

interface Media { id: string; alt: string; status: string; url?: string }

const short = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 12);

async function stagedUpload(gql: Gql, file: string): Promise<string> {
  const data = (await gql(
    `mutation($input: [StagedUploadInput!]!) { stagedUploadsCreate(input: $input) { stagedTargets { url resourceUrl parameters { name value } } userErrors { message } } }`,
    { input: [{ filename: path.basename(file), mimeType: "image/png", resource: "IMAGE", httpMethod: "POST", fileSize: String(statSync(file).size) }] },
  )) as { stagedUploadsCreate: { stagedTargets: { url: string; resourceUrl: string; parameters: { name: string; value: string }[] }[]; userErrors: { message: string }[] } };
  const r = data.stagedUploadsCreate;
  if (r.userErrors.length) throw new Error(r.userErrors.map((e) => e.message).join("; "));
  const target = r.stagedTargets[0];
  const form = new FormData();
  for (const p of target.parameters) form.append(p.name, p.value);
  form.append("file", new Blob([readFileSync(file)], { type: "image/png" }), path.basename(file));
  const res = await fetch(target.url, { method: "POST", body: form });
  if (!res.ok) throw new Error(`Upload of ${path.basename(file)} failed: ${res.status}`);
  return target.resourceUrl;
}

async function productByHandle(gql: Gql, handle: string) {
  const data = (await gql(
    `query($handle: String!) { productByIdentifier(identifier: { handle: $handle }) {
      id status handle
      media(first: 50) { nodes { id alt status ... on MediaImage { image { url } } } }
      variants(first: 50) { nodes { id sku selectedOptions { name value } } }
    } }`,
    { handle },
  )) as {
    productByIdentifier: {
      id: string;
      status: string;
      media: { nodes: { id: string; alt: string | null; status: string; image?: { url: string } | null }[] };
      variants: { nodes: { id: string; sku: string | null; selectedOptions: { name: string; value: string }[] }[] };
    } | null;
  };
  const p = data.productByIdentifier;
  if (!p) return null;
  return { ...p, media: p.media.nodes.map((m): Media => ({ id: m.id, alt: m.alt ?? "", status: m.status, url: m.image?.url })) };
}

/** Attaches the files whose alt text is missing, then waits until every image has a CDN URL. */
async function ensureMedia(gql: Gql, handle: string, productId: string, files: { file: string; alt: string }[]) {
  const existing = (await productByHandle(gql, handle))!.media;
  const missing = files.filter((f) => !existing.some((m) => m.alt === f.alt));
  if (missing.length) {
    const media = [];
    for (const f of missing) media.push({ originalSource: await stagedUpload(gql, f.file), mediaContentType: "IMAGE", alt: f.alt });
    const data = (await gql(
      `mutation($productId: ID!, $media: [CreateMediaInput!]!) { productCreateMedia(productId: $productId, media: $media) { mediaUserErrors { field message } } }`,
      { productId, media },
    )) as { productCreateMedia: { mediaUserErrors: { message: string }[] } };
    const errs = data.productCreateMedia.mediaUserErrors;
    if (errs.length) throw new Error(`${handle}: ${errs.map((e) => e.message).join("; ")}`);
  }
  for (let i = 0; i < 40; i++) {
    const media = (await productByHandle(gql, handle))!.media;
    const want = files.map((f) => media.find((m) => m.alt === f.alt));
    const failed = want.find((m) => m?.status === "FAILED");
    if (failed) throw new Error(`${handle}: Shopify could not process image "${failed.alt}".`);
    if (want.every((m) => m?.url)) return new Map(files.map((f, j) => [f.alt, { id: want[j]!.id, url: want[j]!.url! }]));
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(`${handle}: images were still processing after 2 minutes; run the script again.`);
}

async function upsertProduct(gql: Gql, input: Record<string, unknown>, handle: string) {
  const current = await productByHandle(gql, handle);
  if (current && current.status !== "DRAFT") {
    throw new Error(`${handle} already exists with status ${current.status}. This script only manages drafts; leaving it alone.`);
  }
  const data = (await gql(
    `mutation($input: ProductSetInput!, $identifier: ProductSetIdentifiers) {
      productSet(synchronous: true, input: $input, identifier: $identifier) { product { id handle status } userErrors { field message } }
    }`,
    { input: { ...input, status: "DRAFT" }, identifier: current ? { id: current.id } : null },
  )) as { productSet: { product: { id: string; status: string } | null; userErrors: { field: string[]; message: string }[] } };
  const r = data.productSet;
  if (r.userErrors.length || !r.product) throw new Error(`${handle}: ${r.userErrors.map((e) => `${e.field?.join(".")}: ${e.message}`).join("; ")}`);
  if (r.product.status !== "DRAFT") throw new Error(`${handle} is not a draft after saving (status ${r.product.status}).`);
  return { id: r.product.id, created: !current };
}

const sku = (p: LaunchProduct, options: string[]) =>
  `TT-${p.key.toUpperCase()}${options[0] === "Default Title" ? "" : `-${options[0].toUpperCase().replace(/[^A-Z0-9]+/g, "")}`}`;

function productInput(p: LaunchProduct) {
  const single = p.variants.length === 1 && p.variants[0].options[0] === "Default Title";
  return {
    title: p.title,
    handle: p.handle,
    descriptionHtml: p.descriptionHtml,
    productType: p.productType,
    vendor: "Typetees",
    tags: [...p.tags, "customizable"],
    productOptions: [{ name: p.optionName, values: [...new Set(p.variants.map((v) => v.options[0]))].map((name) => ({ name })) }],
    variants: p.variants.map((v) => ({
      optionValues: [{ optionName: p.optionName, name: single ? "Default Title" : v.options[0] }],
      price: p.price,
      sku: sku(p, v.options),
      inventoryPolicy: "CONTINUE",
      inventoryItem: { cost: v.cost.toFixed(2), tracked: false, requiresShipping: true, measurement: { weight: { value: v.weightG, unit: "GRAMS" } } },
    })),
    metafields: [
      {
        namespace: "$app",
        key: "fulfillment",
        type: "json",
        value: JSON.stringify({
          supplier: "PrintDoors",
          productId: p.supplier.productId,
          code: p.supplier.code,
          url: p.supplier.url,
          shipping: p.supplier.shipping,
          variants: Object.fromEntries(p.variants.map((v) => [sku(p, v.options), { sizeId: v.sizeId, colorId: v.colorId, variantCode: v.skuCode, cost: v.cost }])),
          areas: Object.fromEntries(p.areas.map((a) => [a.id, { viewId: a.viewId, master: manifest.products[p.key].areas[a.id].file, sha256: manifest.products[p.key].areas[a.id].sha256 }])),
        }),
      },
    ],
  };
}

async function main() {
  const db = new PrismaClient();
  try {
    const { shop, gql } = await devAdmin(db);
    if (shop !== DEV_SHOP) throw new Error(`Refusing to run against ${shop}: this script only targets ${DEV_SHOP}.`);
    const { shop: info } = (await gql(`{ shop { currencyCode } }`)) as { shop: { currencyCode: string } };
    if (info.currencyCode !== "USD") console.warn(`Note: ${shop} uses ${info.currencyCode}; prices are entered as the USD figures (e.g. 12.00) and display in ${info.currencyCode}.`);

    if (DRY) {
      for (const p of PRODUCTS) {
        const cur = await productByHandle(gql, p.handle);
        console.log(`${cur ? "update" : "create"} DRAFT ${p.handle}: ${p.variants.length} variant(s) at ${p.price}, ${p.zones.length} zone(s)`);
      }
      return;
    }

    // 1. Artwork library: one internal draft holding every print master and stage image.
    const libFiles: { file: string; alt: string; key: string }[] = [];
    for (const p of PRODUCTS) {
      const m = manifest.products[p.key];
      for (const a of p.areas) {
        const file = path.join(DESIGN, m.dir, m.areas[a.id].file);
        libFiles.push({ file, alt: `artwork ${p.key}/${a.id} ${m.areas[a.id].sha256.slice(0, 12)}`, key: `art:${p.key}/${a.id}` });
      }
      const blank = path.join(DESIGN, m.dir, m.mockup);
      libFiles.push({ file: blank, alt: `stage ${p.key} ${short(blank)}`, key: `stage:${p.key}` });
    }
    const lib = await upsertProduct(
      gql,
      {
        title: "Typetees artwork library (internal, do not publish)",
        handle: LIBRARY_HANDLE,
        descriptionHtml: "<p>Internal: holds the locked print artwork and customizer stage images for the launch products. Keep as draft.</p>",
        productType: "Internal",
        vendor: "Typetees",
        tags: ["internal", "do-not-publish"],
        productOptions: [{ name: "Title", values: [{ name: "Default Title" }] }],
        variants: [{ optionValues: [{ optionName: "Title", name: "Default Title" }], price: "0.00", inventoryItem: { tracked: false, requiresShipping: false } }],
      },
      LIBRARY_HANDLE,
    );
    const libMedia = await ensureMedia(gql, LIBRARY_HANDLE, lib.id, libFiles);
    const url = (key: string) => libMedia.get(libFiles.find((f) => f.key === key)!.alt)!.url;
    console.log(`Artwork library ready (${libFiles.length} images).`);

    // 2. Launch products.
    for (const p of PRODUCTS) {
      const m = manifest.products[p.key];
      const saved = await upsertProduct(gql, productInput(p), p.handle);
      const gallery = m.previews.map((f, i) => {
        const file = path.join(DESIGN, m.dir, f);
        return { file, alt: `${p.title}, personalized example ${i + 1} (${short(file)})` };
      });
      await ensureMedia(gql, p.handle, saved.id, gallery);

      const config = templateFor(p, {
        artwork: Object.fromEntries(p.areas.map((a) => [a.id, url(`art:${p.key}/${a.id}`)])),
        mockup: { [m.zoneArea]: url(`stage:${p.key}`) },
        box: { [m.zoneArea]: m.stageBox },
      });
      await db.customizerTemplate.upsert({
        where: { shop_productId: { shop, productId: saved.id } },
        create: { shop, productId: saved.id, productTitle: p.title, productHandle: p.handle, enabled: true, config: JSON.stringify(config) },
        update: { productTitle: p.title, productHandle: p.handle, enabled: true, config: JSON.stringify(config) },
      });
      const r = (await gql(
        `mutation($metafields: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $metafields) { userErrors { field message } } }`,
        { metafields: [{ ownerId: saved.id, namespace: "$app", key: "customizer", type: "json", value: JSON.stringify(toStorefrontConfig(config)) }] },
      )) as { metafieldsSet: { userErrors: { message: string }[] } };
      if (r.metafieldsSet.userErrors.length) throw new Error(`${p.handle}: ${r.metafieldsSet.userErrors.map((e) => e.message).join("; ")}`);
      console.log(`${saved.created ? "Created" : "Updated"} DRAFT ${p.handle} (${p.variants.length} variant(s)), customizer template saved.`);
    }
    console.log("Done. Nothing was published.");
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
