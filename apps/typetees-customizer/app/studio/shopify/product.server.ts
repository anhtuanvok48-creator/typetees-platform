// Shopify product reads and writes for Milestone 6 (design §3, §3.9, §3.10).
// The only Studio module that sends product, variant, media, metafield, tag
// or deletion mutations (T-GUARD-2). Every exported write function calls the
// write guard itself, on top of the guard inside studioGql.
//
// Media rules (A1, E6, I7):
//   - mockups are added with productUpdate(media:), which appends;
//   - productSet never carries `files`, except setCreatedProductFiles, which
//     only removes confirmed Studio-owned media from a Studio-created product
//     and keeps every other current image;
//   - adopted products are append-only.

import { createHash } from "node:crypto";
import { canonicalJson } from "../../models/snapshots.server";
import { assertStudioWriteAllowed } from "./guard.server";
import { expectNoUserErrors, ShopifyApiError, type StudioGql } from "./admin.server";

const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

// ---------------------------------------------------------------------------
// Read model
// ---------------------------------------------------------------------------

export interface ShopifyVariant {
  id: string;
  title: string;
  position: number;
  sku: string | null;
  barcode: string | null;
  price: string;
  compareAtPrice: string | null;
  inventoryPolicy: string;
  taxable: boolean;
  selectedOptions: { name: string; value: string }[];
  inventoryItem: {
    tracked: boolean;
    requiresShipping: boolean;
    unitCost: { amount: string; currencyCode: string } | null;
    measurement: { weight: { value: number; unit: string } | null } | null;
  } | null;
}

export interface ShopifyMedia {
  id: string;
  alt: string | null;
  status: string;
  mediaContentType: string;
  url: string | null;
  width: number | null;
  height: number | null;
}

export interface ShopifyMetafield {
  namespace: string;
  key: string;
  type: string;
  value: string;
}

export interface ShopifyProduct {
  id: string;
  handle: string;
  title: string;
  status: string;
  descriptionHtml: string;
  vendor: string;
  productType: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  options: { name: string; position: number; values: string[] }[];
  variants: ShopifyVariant[];
  media: ShopifyMedia[];
  metafields: ShopifyMetafield[];
  /** The app's own `$app` metafields, keyed by key (customizer, studio, fulfillment). */
  appMetafields: Record<string, string | null>;
}

const VARIANT_FIELDS = `id title position sku barcode price compareAtPrice inventoryPolicy taxable
  selectedOptions { name value }
  inventoryItem { tracked requiresShipping unitCost { amount currencyCode } measurement { weight { value unit } } }`;
const MEDIA_FIELDS = `id alt status mediaContentType ... on MediaImage { image { url width height } }`;

/** Reads the product with every variant, media item and readable metafield (paginated to the end). */
export async function readProduct(gql: StudioGql, productId: string): Promise<ShopifyProduct | null> {
  type Page<T> = { nodes: T[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
  const head = await gql<{
    product: null | (Omit<ShopifyProduct, "variants" | "media" | "metafields" | "appMetafields" | "options"> & {
      options: { name: string; position: number; optionValues: { name: string }[] }[];
      customizer: { value: string } | null;
      studio: { value: string } | null;
      fulfillment: { value: string } | null;
    });
  }>(
    `query studioProduct($id: ID!) { product(id: $id) {
      id handle title status descriptionHtml vendor productType tags createdAt updatedAt
      options { name position optionValues { name } }
      customizer: metafield(namespace: "$app", key: "customizer") { value }
      studio: metafield(namespace: "$app", key: "studio") { value }
      fulfillment: metafield(namespace: "$app", key: "fulfillment") { value }
    } }`,
    { id: productId },
  );
  if (!head.product) return null;
  const p = head.product;

  async function all<T>(field: "variants" | "media" | "metafields", fields: string): Promise<T[]> {
    const out: T[] = [];
    let after: string | null = null;
    for (let i = 0; i < 50; i++) {
      const d: { product: Record<string, Page<T>> | null } = await gql(
        `query studioProductPage($id: ID!, $after: String) { product(id: $id) { ${field}(first: 100, after: $after) { nodes { ${fields} } pageInfo { hasNextPage endCursor } } } }`,
        { id: productId, after },
      );
      if (!d.product) throw new ShopifyApiError(`Product ${productId} disappeared while reading ${field}.`, "NOT_FOUND");
      const page = d.product[field];
      out.push(...page.nodes);
      if (!page.pageInfo.hasNextPage) return out;
      after = page.pageInfo.endCursor;
    }
    throw new ShopifyApiError(`Too many ${field} on ${productId}.`, "TOO_MANY");
  }

  const variants = await all<ShopifyVariant>("variants", VARIANT_FIELDS);
  const rawMedia = await all<{ id: string; alt: string | null; status: string; mediaContentType: string; image?: { url: string; width: number; height: number } | null }>("media", MEDIA_FIELDS);
  const metafields = await all<ShopifyMetafield>("metafields", "namespace key type value");
  return {
    id: p.id,
    handle: p.handle,
    title: p.title,
    status: p.status,
    descriptionHtml: p.descriptionHtml,
    vendor: p.vendor,
    productType: p.productType,
    tags: p.tags,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    options: p.options.map((o) => ({ name: o.name, position: o.position, values: o.optionValues.map((v) => v.name) })),
    variants: variants.sort((a, b) => a.position - b.position),
    media: rawMedia.map((m) => ({ id: m.id, alt: m.alt, status: m.status, mediaContentType: m.mediaContentType, url: m.image?.url ?? null, width: m.image?.width ?? null, height: m.image?.height ?? null })),
    metafields,
    appMetafields: { customizer: p.customizer?.value ?? null, studio: p.studio?.value ?? null, fulfillment: p.fulfillment?.value ?? null },
  };
}

/**
 * sha256 over the fields Studio manages, as read back from Shopify (§3.6):
 * title, handle, status, variants (id, sku, price, options), media ids in
 * order, and the three `$app` metafield values.
 */
export function productFingerprint(p: ShopifyProduct) {
  return sha256(
    canonicalJson({
      title: p.title,
      handle: p.handle,
      status: p.status,
      variants: p.variants.map((v) => ({ id: v.id, sku: v.sku ?? "", price: v.price, options: v.selectedOptions.map((o) => `${o.name}=${o.value}`) })),
      media: p.media.map((m) => m.id),
      metafields: { customizer: p.appMetafields.customizer, studio: p.appMetafields.studio, fulfillment: p.appMetafields.fulfillment },
    }),
  );
}

/** Field names that differ between two fingerprinted snapshots (for conflict events). */
/**
 * sha256 of each managed $app metafield value. Snapshots stored in the audit log keep these hashes,
 * not the values: the log redacts URL query strings, so a stored value would no longer compare equal.
 */
export function appMetafieldHashes(m: Record<string, string | null | undefined>): Record<string, string | null> {
  return Object.fromEntries(["customizer", "studio", "fulfillment"].map((k) => [k, m[k] == null ? null : createHash("sha256").update(m[k] as string).digest("hex")]));
}

/** Compact record of the managed fields, kept in the audit log so a later conflict can name what changed. */
export function managedSnapshot(p: ShopifyProduct) {
  return {
    title: p.title,
    handle: p.handle,
    status: p.status,
    variants: p.variants.map((v) => ({ id: v.id, sku: v.sku, price: v.price, selectedOptions: v.selectedOptions })),
    media: p.media.map((m) => ({ id: m.id })),
    appMetafieldHashes: appMetafieldHashes(p.appMetafields),
  };
}

export function fingerprintDiff(a: ShopifyProduct, b: ShopifyProduct): string[] {
  const out: string[] = [];
  for (const k of ["title", "handle", "status"] as const) if (a[k] !== b[k]) out.push(k);
  const vk = (p: ShopifyProduct) => canonicalJson(p.variants.map((v) => [v.id, v.sku ?? "", v.price, v.selectedOptions]));
  if (vk(a) !== vk(b)) out.push("variants");
  if (a.media.map((m) => m.id).join() !== b.media.map((m) => m.id).join()) out.push("media");
  for (const k of ["customizer", "studio", "fulfillment"]) if (a.appMetafields[k] !== b.appMetafields[k]) out.push(`metafield:${k}`);
  return out;
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

export async function productIdByHandle(gql: StudioGql, handle: string): Promise<string | null> {
  const d = await gql<{ productByIdentifier: { id: string } | null }>(`query studioHandle($h: String!) { productByIdentifier(identifier: { handle: $h }) { id } }`, { h: handle });
  return d.productByIdentifier?.id ?? null;
}

/** Store-wide SKU lookup: sku → variants that use it (with their product). */
export async function findSkus(gql: StudioGql, skus: string[]): Promise<Map<string, { variantId: string; productId: string; productTitle: string }[]>> {
  const out = new Map<string, { variantId: string; productId: string; productTitle: string }[]>();
  for (const sku of [...new Set(skus)]) {
    if (!sku) continue;
    if (/["\\]/.test(sku)) throw new ShopifyApiError(`SKU "${sku}" contains characters Studio does not accept.`, "BAD_SKU");
    const d = await gql<{ productVariants: { nodes: { id: string; sku: string | null; product: { id: string; title: string } }[] } }>(
      `query studioSku($q: String!) { productVariants(first: 50, query: $q) { nodes { id sku product { id title } } } }`,
      { q: `sku:"${sku}"` },
    );
    // The search is a prefix/token match: keep exact matches only.
    out.set(sku, d.productVariants.nodes.filter((n) => (n.sku ?? "") === sku).map((n) => ({ variantId: n.id, productId: n.product.id, productTitle: n.product.title })));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Order history (§3.10 + §12.1, rule order-history/v1-createdAt)
// ---------------------------------------------------------------------------

export const ORDER_HISTORY_RULE = "order-history/v1-createdAt";
const DAY = 24 * 60 * 60 * 1000;

export interface OrderHistoryResult {
  result: "none" | "found" | "unknown";
  reason: string;
  evidence: Record<string, unknown>;
}

export async function orderHistoryCheck(gql: StudioGql, productId: string, now = new Date()): Promise<OrderHistoryResult> {
  const numeric = productId.split("/").pop() ?? "";
  const evidence: Record<string, unknown> = { rule: ORDER_HISTORY_RULE, productId, checkedAt: now.toISOString() };
  const unknown = (reason: string) => ({ result: "unknown" as const, reason, evidence });
  if (!/^\d+$/.test(numeric)) return unknown("Not a Shopify product id.");
  try {
    const meta = await gql<{ shop: { createdAt: string | null }; currentAppInstallation: { accessScopes: { handle: string }[] } }>(
      `query studioOrderMeta { shop { createdAt } currentAppInstallation { accessScopes { handle } } }`,
    );
    const scopes = meta.currentAppInstallation.accessScopes.map((s) => s.handle);
    const allOrders = scopes.includes("read_all_orders");
    evidence.scopes = scopes;
    evidence.shopCreatedAt = meta.shop.createdAt;

    // Product search to the last page (both paths need it).
    let hits = 0;
    let pages = 0;
    let after: string | null = null;
    for (;;) {
      const d: { orders: { nodes: { id: string }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await gql(
        `query studioProductOrders($q: String!, $after: String) { orders(first: 250, after: $after, query: $q) { nodes { id } pageInfo { hasNextPage endCursor } } }`,
        { q: `product_id:${numeric} status:any`, after },
      );
      pages++;
      hits += d.orders.nodes.length;
      if (!d.orders.pageInfo.hasNextPage) break;
      if (pages >= 400) return unknown("The product order search did not reach its last page.");
      after = d.orders.pageInfo.endCursor;
    }
    evidence.productSearch = { query: `product_id:${numeric} status:any`, pages, hits };
    if (hits > 0) return { result: "found", reason: `${hits} order(s) contain this product.`, evidence };

    if (allOrders) return { result: "none", reason: "read_all_orders is granted and the complete product search found no orders.", evidence: { ...evidence, path: 1 } };

    // Path 2: young store, everything visible (§12.1).
    evidence.path = 2;
    const created = meta.shop.createdAt ? new Date(meta.shop.createdAt) : null;
    if (!created || Number.isNaN(created.getTime())) return unknown("shop.createdAt could not be read.");
    const cutoff = new Date(now.getTime() - 59 * DAY);
    if (created <= cutoff) return unknown("The store is older than 59 days and read_all_orders is not granted, so older orders are not visible.");

    let scanned = 0;
    let scanPages = 0;
    let oldest: string | null = null;
    let suspicious: string | null = null;
    after = null;
    for (;;) {
      const d: { orders: { nodes: { name: string; createdAt: string; processedAt: string | null }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await gql(
        `query studioAllOrders($after: String) { orders(first: 250, after: $after, query: "status:any") { nodes { name createdAt processedAt } pageInfo { hasNextPage endCursor } } }`,
        { after },
      );
      scanPages++;
      for (const o of d.orders.nodes) {
        scanned++;
        for (const t of [o.createdAt, o.processedAt]) {
          if (!t) continue;
          const at = new Date(t);
          if (!oldest || at < new Date(oldest)) oldest = t;
          if (!suspicious && (at < created || at <= cutoff)) suspicious = o.name;
        }
      }
      if (!d.orders.pageInfo.hasNextPage) break;
      if (scanPages >= 400) return unknown("The full order scan did not reach its last page.");
      after = d.orders.pageInfo.endCursor;
    }
    const count = await gql<{ ordersCount: { count: number; precision: string } | null }>(`query studioOrdersCount { ordersCount(limit: null, query: "status:any") { count precision } }`);
    evidence.scan = { pages: scanPages, orders: scanned, oldest };
    evidence.ordersCount = count.ordersCount;
    if (suspicious) return unknown(`Order ${suspicious} is dated before the store was created or older than 59 days (imported or back-dated history).`);
    if (!count.ordersCount || count.ordersCount.precision !== "EXACT") return unknown("ordersCount is not EXACT.");
    if (count.ordersCount.count !== scanned) return unknown(`ordersCount (${count.ordersCount.count}) differs from the scanned count (${scanned}).`);
    return { result: "none", reason: "The store is younger than 59 days, every order is visible, and the complete product search found no orders.", evidence };
  } catch (err) {
    return unknown(`The order check could not complete: ${(err as Error).message}`.slice(0, 500));
  }
}

// ---------------------------------------------------------------------------
// Writes (guarded)
// ---------------------------------------------------------------------------

export interface ProductSetVariantInput {
  id?: string;
  optionValues: { optionName: string; name: string }[];
  sku?: string;
  price?: string;
  inventoryPolicy?: "CONTINUE" | "DENY";
  inventoryItem?: { tracked?: boolean; cost?: string; measurement?: { weight: { value: number; unit: "GRAMS" } }; requiresShipping?: boolean };
  barcode?: string | null;
  compareAtPrice?: string | null;
  taxable?: boolean;
}

export interface ProductSetInput {
  title?: string;
  handle?: string;
  status?: "DRAFT";
  vendor?: string;
  productType?: string;
  descriptionHtml?: string;
  tags?: string[];
  productOptions?: { name: string; values: { name: string }[] }[];
  variants?: ProductSetVariantInput[];
  metafields?: { namespace: string; key: string; type: string; value: string }[];
}

/**
 * productSet without media. Refuses any `files` key (E6): media only change
 * through appendMedia or setCreatedProductFiles. `id` given → update that
 * product; otherwise create (status must be DRAFT).
 */
export async function productSetWithoutFiles(shop: string, gql: StudioGql, input: ProductSetInput, productId?: string) {
  assertStudioWriteAllowed(shop);
  if ("files" in (input as Record<string, unknown>)) throw new ShopifyApiError("productSet with files is not allowed here (E6).", "FILES_REFUSED");
  if (!productId && input.status !== "DRAFT") throw new ShopifyApiError("Studio creates DRAFT products only.", "NOT_DRAFT");
  const d = await gql<{ productSet: { product: { id: string; handle: string; updatedAt: string; variants: { nodes: { id: string; sku: string | null; selectedOptions: { name: string; value: string }[] }[] } } | null; userErrors: { field: string[]; message: string; code: string }[] } }>(
    `mutation studioProductSet($input: ProductSetInput!, $identifier: ProductSetIdentifiers) {
      productSet(synchronous: true, input: $input, identifier: $identifier) {
        product { id handle updatedAt variants(first: 100) { nodes { id sku selectedOptions { name value } } } }
        userErrors { field message code }
      } }`,
    { input, identifier: productId ? { id: productId } : null },
  );
  expectNoUserErrors("productSet", d.productSet);
  if (!d.productSet.product) throw new ShopifyApiError("productSet returned no product.", "EMPTY_PAYLOAD");
  return d.productSet.product;
}

export interface MediaUpload {
  filename: string;
  mimeType: string;
  bytes: Buffer;
  alt: string;
}

/** Fetch used for staged-upload POSTs (replaced in tests). Its parameters are credentials: never logged. */
export type UploadFetch = (url: string, init: { method: string; body: FormData }) => Promise<{ ok: boolean; status: number }>;

let defaultUploadFetch: UploadFetch = (url, init) => fetch(url, init);
/** Tests replace the staged-upload POST (null restores fetch). */
export function setUploadFetch(fn: UploadFetch | null) {
  defaultUploadFetch = fn ?? ((url, init) => fetch(url, init));
}

/**
 * Uploads images through staged uploads and appends them to the product with
 * productUpdate(media:). Returns the media ids Shopify assigned, matched by alt
 * text. Never removes anything (append-only).
 */
export async function appendMedia(shop: string, gql: StudioGql, productId: string, items: MediaUpload[], uploadFetch?: UploadFetch) {
  assertStudioWriteAllowed(shop);
  if (!items.length) return [];
  const staged = await gql<{ stagedUploadsCreate: { stagedTargets: { url: string; resourceUrl: string; parameters: { name: string; value: string }[] }[]; userErrors: { field: string[]; message: string }[] } }>(
    `mutation studioStage($input: [StagedUploadInput!]!) { stagedUploadsCreate(input: $input) { stagedTargets { url resourceUrl parameters { name value } } userErrors { field message } } }`,
    { input: items.map((f) => ({ resource: "IMAGE", filename: f.filename, mimeType: f.mimeType, httpMethod: "POST", fileSize: String(f.bytes.length) })) },
  );
  expectNoUserErrors("stagedUploadsCreate", staged.stagedUploadsCreate);
  const targets = staged.stagedUploadsCreate.stagedTargets;
  if (targets.length !== items.length) throw new ShopifyApiError("stagedUploadsCreate returned the wrong number of targets.", "STAGED_MISMATCH");
  for (let i = 0; i < items.length; i++) {
    const form = new FormData();
    for (const p of targets[i].parameters) form.append(p.name, p.value);
    form.append("file", new Blob([new Uint8Array(items[i].bytes)], { type: items[i].mimeType }), items[i].filename);
    const res = await (uploadFetch ?? defaultUploadFetch)(targets[i].url, { method: "POST", body: form });
    if (!res.ok) throw new ShopifyApiError(`Upload of ${items[i].filename} failed (HTTP ${res.status}).`, "UPLOAD_FAILED");
  }
  const d = await gql<{ productUpdate: { product: { id: string } | null; userErrors: { field: string[]; message: string }[] } }>(
    `mutation studioAppendMedia($product: ProductUpdateInput!, $media: [CreateMediaInput!]) { productUpdate(product: $product, media: $media) { product { id } userErrors { field message } } }`,
    { product: { id: productId }, media: items.map((f, i) => ({ originalSource: targets[i].resourceUrl, alt: f.alt, mediaContentType: "IMAGE" })) },
  );
  expectNoUserErrors("productUpdate", d.productUpdate);
  return items.map((f) => f.alt);
}

export async function metafieldsSet(shop: string, gql: StudioGql, ownerId: string, values: { key: string; value: unknown }[]) {
  assertStudioWriteAllowed(shop);
  const d = await gql<{ metafieldsSet: { metafields: { key: string }[] | null; userErrors: { field: string[]; message: string; code: string }[] } }>(
    `mutation studioMetafields($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { metafields { key } userErrors { field message code } } }`,
    { m: values.map((v) => ({ ownerId, namespace: "$app", key: v.key, type: "json", value: typeof v.value === "string" ? v.value : JSON.stringify(v.value) })) },
  );
  expectNoUserErrors("metafieldsSet", d.metafieldsSet);
}

export async function metafieldsDelete(shop: string, gql: StudioGql, ownerId: string, keys: string[]) {
  assertStudioWriteAllowed(shop);
  const d = await gql<{ metafieldsDelete: { userErrors: { field: string[]; message: string }[] } }>(
    `mutation studioMetafieldsDelete($m: [MetafieldIdentifierInput!]!) { metafieldsDelete(metafields: $m) { userErrors { field message } } }`,
    { m: keys.map((key) => ({ ownerId, namespace: "$app", key })) },
  );
  expectNoUserErrors("metafieldsDelete", d.metafieldsDelete);
}

export async function tagsAdd(shop: string, gql: StudioGql, productId: string, tags: string[]) {
  assertStudioWriteAllowed(shop);
  const d = await gql<{ tagsAdd: { userErrors: { field: string[]; message: string }[] } }>(`mutation studioTagsAdd($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { userErrors { field message } } }`, { id: productId, tags });
  expectNoUserErrors("tagsAdd", d.tagsAdd);
}

/** Deletes a product (and, per Shopify, its media). Callers check eligibility first (§4.2 discard). */
export async function deleteProduct(shop: string, gql: StudioGql, productId: string) {
  assertStudioWriteAllowed(shop);
  const d = await gql<{ productDelete: { deletedProductId: string | null; userErrors: { field: string[]; message: string }[] } }>(
    `mutation studioProductDelete($input: ProductDeleteInput!) { productDelete(input: $input, synchronous: true) { deletedProductId userErrors { field message } } }`,
    { input: { id: productId } },
  );
  expectNoUserErrors("productDelete", d.productDelete);
  return d.productDelete.deletedProductId;
}

// ---------------------------------------------------------------------------
// Studio media ownership and the only productSet.files path (§3.9, A1)
// ---------------------------------------------------------------------------

/** Alt-text tag that marks Studio media: `[tt:<first 12 hex of the mockup sha256>]`. */
export const mediaTag = (sha: string) => `[tt:${sha.slice(0, 12)}]`;

/** A media item is Studio-owned only if its id is recorded AND its alt carries the matching tag. */
export function isStudioOwned(media: Pick<ShopifyMedia, "id" | "alt">, mediaMap: Record<string, { mediaGid: string; sha256: string }>) {
  const rec = Object.values(mediaMap).find((m) => m.mediaGid === media.id);
  return Boolean(rec && (media.alt ?? "").includes(mediaTag(rec.sha256)));
}

export class MediaRemovalRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaRemovalRefused";
  }
}

/**
 * Removes confirmed Studio-owned media from a Studio-created DRAFT product
 * with productSet(files:), keeping every other current image by id, in the
 * current order. Steps 1–8 of design §3.9 (A1). Not exposed in the UI in
 * Milestone 6 (decision I8).
 */
export async function setCreatedProductFiles(input: {
  shop: string;
  gql: StudioGql;
  mode: string;
  productId: string;
  mediaMap: Record<string, { mediaGid: string; sha256: string }>;
  removeMediaIds: string[];
  confirmation: { kind: "permanently-delete-studio-images"; mediaIds: string[] } | null;
  /** Backs up the bytes of non-Studio images before the call (step 5). */
  backupImages: (media: ShopifyMedia[]) => Promise<void>;
}) {
  const { shop, gql, productId, mediaMap, removeMediaIds } = input;
  assertStudioWriteAllowed(shop);
  if (input.mode !== "created") throw new MediaRemovalRefused("Media can only be removed from products Studio created.");
  const confirmed = input.confirmation?.kind === "permanently-delete-studio-images" && [...input.confirmation.mediaIds].sort().join() === [...removeMediaIds].sort().join();
  if (!confirmed) throw new MediaRemovalRefused("Removing images needs the separate “Permanently delete these Studio images” confirmation for exactly these images.");
  if (!removeMediaIds.length) throw new MediaRemovalRefused("No images to remove.");

  for (let attempt = 1; attempt <= 3; attempt++) {
    const before = await readProduct(gql, productId);
    if (!before) throw new MediaRemovalRefused("The product no longer exists.");
    if (before.status !== "DRAFT") throw new MediaRemovalRefused("Images are only removed from DRAFT products.");
    for (const id of removeMediaIds) {
      const m = before.media.find((x) => x.id === id);
      if (!m) throw new MediaRemovalRefused(`Image ${id} is not on the product.`);
      if (!isStudioOwned(m, mediaMap)) throw new MediaRemovalRefused(`Image ${id} is not a Studio image (ownership could not be established), so it is kept.`);
    }
    const keep = before.media.filter((m) => !removeMediaIds.includes(m.id));
    await input.backupImages(keep.filter((m) => !isStudioOwned(m, mediaMap)));
    // Step 7: the gallery must not have changed since the read.
    const check = await readProduct(gql, productId);
    if (!check || check.updatedAt !== before.updatedAt || check.media.map((m) => m.id).join() !== before.media.map((m) => m.id).join()) continue;

    const d = await gql<{ productSet: { product: { id: string } | null; userErrors: { field: string[]; message: string; code: string }[] } }>(
      `mutation studioProductSetFiles($input: ProductSetInput!, $identifier: ProductSetIdentifiers) {
        productSet(synchronous: true, input: $input, identifier: $identifier) { product { id } userErrors { field message code } } }`,
      { input: { files: keep.map((m) => ({ id: m.id })) }, identifier: { id: productId } },
    );
    expectNoUserErrors("productSet", d.productSet);
    const after = await readProduct(gql, productId);
    const lost = keep.filter((m) => !after?.media.some((x) => x.id === m.id)).map((m) => m.id);
    return { removed: removeMediaIds, kept: keep.map((m) => m.id), lost };
  }
  throw new MediaRemovalRefused("The product's images kept changing while Studio was reading them. Nothing was removed; try again.");
}
