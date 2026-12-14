// Milestone 6: applying an approved Studio artwork version to a Shopify
// product (design: docs/typetees-studio/MILESTONE_6_TECHNICAL_DESIGN.md).
//
// This module holds the application model: audit events (with redaction),
// validation, payload building and hashing, prepare, adoption check and
// backup, and confirm (which queues the apply_artwork job). The job itself is
// in studio-apply-job.server.ts; restore, discard, detach, conflict resolution
// and webhooks in studio-application-ops.server.ts. Shopify calls go through
// app/studio/shopify/* only.

import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { Prisma, type ProductApplication } from "@prisma/client";
import db from "../db.server";
import { readTemplateConfig, toStorefrontConfig, type TemplateConfig } from "../customizer/schema";
import { compileTemplateConfig, StudioCompileError } from "../studio/compile";
import { canonicalJson } from "./snapshots.server";
import { readFileBytes, storeStudioFile } from "./files.server";
import { enqueue } from "./jobs.server";
import { mockupWriteTarget } from "./studio-mockups.server";
import type { StudioGql } from "../studio/shopify/admin.server";
import { studioWriteRefusal } from "../studio/shopify/guard.server";
import { findSkus, mediaTag, orderHistoryCheck, productFingerprint, productIdByHandle, readProduct, type OrderHistoryResult, type ShopifyProduct } from "../studio/shopify/product.server";

const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

export const TERMINAL_STATUSES = ["deleted", "detached", "discarded"] as const;
export const APPLICATION_STATUSES = ["draft", "prepared", "applying", "applied", "failed", "conflict", ...TERMINAL_STATUSES] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const isTerminal = (s: string) => (TERMINAL_STATUSES as readonly string[]).includes(s);

export class ApplicationError extends Error {
  constructor(
    message: string,
    readonly code: string = "INVALID",
    readonly problems: string[] = [],
  ) {
    super(message);
    this.name = "ApplicationError";
  }
}

// ---------------------------------------------------------------------------
// Actor and audit events (design §5.1)
// ---------------------------------------------------------------------------

export interface Actor {
  type: "staff" | "system" | "webhook" | "job";
  staffUserId?: string;
  staffName?: string;
}

/** Actor from an authenticate.admin() result: staff id from the session token `sub` (D7, I10). */
export function staffActor(auth: { sessionToken?: { sub?: string } | null; session?: { firstName?: string | null; lastName?: string | null } }): Actor {
  const sub = auth.sessionToken?.sub;
  const name = [auth.session?.firstName, auth.session?.lastName].filter(Boolean).join(" ");
  return { type: "staff", ...(sub ? { staffUserId: String(sub) } : {}), ...(name ? { staffName: name } : {}) };
}

const SECRET_KEY = /token|secret|password|passwd|hmac|signature|^sig$|authorization|cookie|session|apikey|api_key|parameters|credential/i;

/**
 * Removes credentials before anything is written to an event: secret-looking
 * keys, staged-upload `parameters`, and the query string of any URL (signed
 * file links, staged-upload URLs, CDN signatures).
 */
export function redact<T>(value: T): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return v.replace(/(https?:\/\/[^\s?"']+)\?[^\s"']*/g, "$1?[redacted]");
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = SECRET_KEY.test(k) ? "[redacted]" : walk(x);
      return out;
    }
    return v;
  };
  return walk(value) as T;
}

type Client = Prisma.TransactionClient | typeof db;

export interface EventInput {
  application: Pick<ProductApplication, "id" | "shop" | "artworkId" | "shopifyProductId">;
  action: string;
  result: "ok" | "failed" | "skipped" | "conflict" | "info";
  actor?: Actor;
  step?: string;
  version?: { id: string; version: number; productBaseId: string } | null;
  mockupTemplateId?: string | null;
  payloadHash?: string | null;
  previousPayloadHash?: string | null;
  error?: { code?: string; message: string; userErrors?: unknown[] } | null;
  details?: Record<string, unknown>;
  durationMs?: number;
  /** Makes the event idempotent: a second insert with the same key is skipped. */
  dedupeKey?: string;
}

/** Appends an event (append-only table). Returns null when the dedupeKey already exists. */
export async function recordEvent(input: EventInput, client: Client = db) {
  const data: Prisma.ApplicationEventUncheckedCreateInput = {
    shop: input.application.shop,
    applicationId: input.application.id,
    action: input.action,
    result: input.result,
    step: input.step ?? null,
    actor: redact(input.actor ?? { type: "system" }) as Prisma.InputJsonValue,
    artworkId: input.application.artworkId,
    artworkVersionId: input.version?.id ?? null,
    artworkVersion: input.version?.version ?? null,
    productBaseId: input.version?.productBaseId ?? null,
    mockupTemplateId: input.mockupTemplateId ?? null,
    shopifyProductId: input.application.shopifyProductId ?? null,
    payloadHash: input.payloadHash ?? null,
    previousPayloadHash: input.previousPayloadHash ?? null,
    error: input.error ? (redact({ ...input.error, message: input.error.message.slice(0, 2000) }) as Prisma.InputJsonValue) : Prisma.DbNull,
    details: redact(input.details ?? {}) as Prisma.InputJsonValue,
    durationMs: input.durationMs ?? null,
    dedupeKey: input.dedupeKey ?? null,
  };
  if (input.dedupeKey) {
    const existing = await client.applicationEvent.findUnique({ where: { dedupeKey: input.dedupeKey } });
    if (existing) return null;
    try {
      return await client.applicationEvent.create({ data });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return null;
      throw err;
    }
  }
  return client.applicationEvent.create({ data });
}

// ---------------------------------------------------------------------------
// Selection, context and validation (design §4.1 step 3)
// ---------------------------------------------------------------------------

export interface Selection {
  mode: "created" | "adopted";
  artworkVersionId: string;
  mockupTemplateId: string;
  viewKeys: string[];
  variantKeys: string[];
  /** Sample personalization the chosen mockups were rendered with ({} = none). */
  sample: Record<string, string>;
  /** Created products. */
  title?: string;
  handle?: string;
  price?: string;
  optionName?: string;
  vendor?: string;
  productType?: string;
  /** Adopted products. */
  productId?: string;
}

const HANDLE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PRICE = /^\d{1,7}(?:\.\d{1,2})?$/;
const SKU = /^[A-Z0-9-]{1,64}$/;
const PLACEHOLDER_CODE = /^PILOT-|^TODO|^TBD|^UNVERIFIED/i;

/** Display value of a base option value on Shopify ("black" → "Black"). Decision I12. */
export const optionDisplay = (v: string) => v.replace(/(^|[\s-])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase());

export function generatedSku(artworkKey: string, baseKey: string, variantKey: string) {
  return `TT-${artworkKey}-${baseKey}-${variantKey}`.toUpperCase().replace(/[^A-Z0-9-]+/g, "-").replace(/-+/g, "-").slice(0, 64);
}

async function loadVersion(shop: string, versionId: string) {
  return db.artworkVersion.findFirst({
    where: { id: versionId, artwork: { shop } },
    include: {
      artwork: true,
      layers: { include: { file: true } },
      productBase: { include: { productionTemplates: true, variants: { orderBy: { sortOrder: "asc" } } } },
      customizationProfile: { include: { zones: true } },
    },
  });
}
export type VersionContext = NonNullable<Awaited<ReturnType<typeof loadVersion>>>;

export interface ValidationResult {
  errors: string[];
  warnings: string[];
  version: VersionContext | null;
  product: ShopifyProduct | null;
  orders: OrderHistoryResult | null;
  mockups: { id: string; viewKey: string; viewLabel: string; viewSort: number; variantKey: string; variantSort: number; fileId: string; sha256: string; mimeType: string; width: number; height: number }[];
  config: TemplateConfig | null;
  /** base variant id → { variantGid?, sku, optionValue } */
  variants: { baseVariantId: string; key: string; optionValue: string; sku: string; supplierVariantCode: string; cost: string | null; weightG: number | null; existing?: { id: string; price: string } }[];
}

/**
 * Validates a selection (read only: DB and Shopify reads, no writes). For
 * adoption it also runs the pre-adoption check (§3.7 Step A) and the order
 * history check (§3.10).
 */
export async function validateSelection(shop: string, sel: Selection, gql: StudioGql | null, opts: { applicationId?: string; now?: Date } = {}): Promise<ValidationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const res: ValidationResult = { errors, warnings, version: null, product: null, orders: null, mockups: [], config: null, variants: [] };

  const refusal = studioWriteRefusal(shop);
  if (refusal) errors.push(`Shopify writes are not allowed for this store: ${refusal}`);

  const version = await loadVersion(shop, sel.artworkVersionId);
  if (!version) {
    errors.push("Artwork version not found.");
    return res;
  }
  res.version = version;
  if (version.status !== "approved" || !version.lockedAt) errors.push("Only approved (locked) artwork versions can be applied.");
  if (version.productBase.status !== "active" || !version.productBase.lockedAt) errors.push("The product base version must be active (locked).");
  const profile = version.customizationProfile;
  if (profile && (profile.status !== "active" || !profile.lockedAt)) errors.push("The customization profile version must be active (locked).");

  // Variants: enabled base variants, verified supplier codes.
  const byKey = new Map(version.productBase.variants.map((v) => [v.key, v]));
  if (!sel.variantKeys.length) errors.push("Pick at least one colour/variant.");
  for (const key of sel.variantKeys) {
    const v = byKey.get(key);
    if (!v) errors.push(`Variant "${key}" is not part of the product base.`);
    else if (!v.enabled) errors.push(`Variant "${key}" is disabled on the product base.`);
    else if (PLACEHOLDER_CODE.test(v.supplierVariantCode)) errors.push(`Variant "${key}" has an unverified supplier code (${v.supplierVariantCode}). Verify it before applying (E3).`);
  }

  // Mockups: one done render per chosen view × variant, for the chosen sample.
  const template = await db.mockupTemplate.findFirst({ where: { id: sel.mockupTemplateId, shop }, include: { views: true } });
  if (!template) errors.push("Mockup template not found.");
  else {
    if (template.productBaseId !== version.productBaseId) errors.push("The mockup template belongs to another product base version.");
    if (template.status !== "active" || !template.lockedAt) errors.push("The mockup template must be active (locked).");
    if (!sel.viewKeys.length) errors.push("Pick at least one mockup view.");
    const sampleJson = canonicalJson(sel.sample ?? {});
    const rows = await db.generatedMockup.findMany({
      where: { shop, artworkVersionId: version.id, status: "done", view: { mockupTemplateId: template.id, key: { in: sel.viewKeys } }, productBaseVariant: { key: { in: sel.variantKeys } } },
      include: { view: true, productBaseVariant: true, file: true },
      orderBy: { createdAt: "asc" },
    });
    for (const viewKey of sel.viewKeys) {
      const view = template.views.find((v) => v.key === viewKey);
      if (!view) {
        errors.push(`View "${viewKey}" is not in the mockup template.`);
        continue;
      }
      if (!view.usedForGallery) warnings.push(`View "${view.label || view.key}" is not marked for the gallery.`);
      for (const variantKey of sel.variantKeys) {
        const row = rows.find((r) => r.view.key === viewKey && r.productBaseVariant?.key === variantKey && canonicalJson(r.sampleInputs ?? {}) === sampleJson && r.file);
        if (!row || !row.file) errors.push(`No finished mockup for view "${view.label || viewKey}" × "${variantKey}" with this sample. Render it first.`);
        else res.mockups.push({ id: row.id, viewKey, viewLabel: view.label || view.key, viewSort: view.sortOrder, variantKey, variantSort: row.productBaseVariant!.sortOrder, fileId: row.file.id, sha256: row.file.sha256, mimeType: row.file.mimeType, width: row.width, height: row.height });
      }
    }
    res.mockups.sort((a, b) => a.viewSort - b.viewSort || a.variantSort - b.variantSort || a.viewKey.localeCompare(b.viewKey));
  }

  // Template config compiles.
  let current: TemplateConfig | null = null;
  if (sel.mode === "adopted" && sel.productId) {
    const tpl = await db.customizerTemplate.findUnique({ where: { shop_productId: { shop, productId: sel.productId } } });
    if (tpl) current = readTemplateConfig(tpl.config);
  }
  try {
    res.config = compileTemplateConfig({
      shop,
      productionTemplates: version.productBase.productionTemplates,
      layers: version.layers,
      profile: profile ? { requireDesign: profile.requireDesign, zones: profile.zones } : null,
      current,
    });
  } catch (err) {
    if (err instanceof StudioCompileError) errors.push(...err.problems);
    else throw err;
  }

  const optionName = (sel.mode === "created" ? sel.optionName : undefined) ?? ((version.productBase.optionNames as string[])[0] || "Color");
  const chosen = sel.variantKeys.map((k) => byKey.get(k)).filter((v): v is NonNullable<typeof v> => Boolean(v));

  if (sel.mode === "created") {
    if (!sel.title?.trim()) errors.push("Enter a product title.");
    if (!sel.handle || !HANDLE.test(sel.handle)) errors.push("Enter a handle: lowercase letters, digits and dashes.");
    if (!sel.price || !PRICE.test(sel.price) || Number(sel.price) <= 0) errors.push("Enter a price greater than 0 (for example 24.00).");
    if (!optionName.trim()) errors.push("Enter the option name (for example Color).");
    res.variants = chosen.map((v) => ({
      baseVariantId: v.id,
      key: v.key,
      optionValue: optionDisplay(String((v.optionValues as string[])[0] ?? v.key)),
      sku: generatedSku(version.artwork.key, version.productBase.key, v.key),
      supplierVariantCode: v.supplierVariantCode,
      cost: v.cost ? v.cost.toFixed(2) : null,
      weightG: v.weightG,
    }));
    for (const v of res.variants) if (!SKU.test(v.sku)) errors.push(`Generated SKU "${v.sku}" is not valid.`);
    if (new Set(res.variants.map((v) => v.sku)).size !== res.variants.length) errors.push("Two variants would get the same SKU.");
    if (gql && !errors.length) {
      const existing = opts.applicationId ? await db.productApplication.findUnique({ where: { id: opts.applicationId } }) : null;
      const handleOwner = await productIdByHandle(gql, sel.handle!);
      if (handleOwner && handleOwner !== existing?.shopifyProductId) errors.push(`The handle "${sel.handle}" is already used by another product.`);
      const hits = await findSkus(gql, res.variants.map((v) => v.sku));
      for (const [sku, list] of hits) {
        const foreign = list.filter((h) => h.productId !== existing?.shopifyProductId);
        if (foreign.length) errors.push(`SKU ${sku} is already used by "${foreign[0].productTitle}" (§3.8).`);
      }
    }
    return res;
  }

  // ----- Adoption: pre-adoption check (§3.7 Step A) -----
  if (!sel.productId || !/^gid:\/\/shopify\/Product\/\d+$/.test(sel.productId)) {
    errors.push("Pick the Shopify product to adopt.");
    return res;
  }
  if (!gql) {
    errors.push("Shopify is not reachable for the pre-adoption check.");
    return res;
  }
  const other = await db.productApplication.findFirst({ where: { shop, activeProductId: sel.productId, ...(opts.applicationId ? { id: { not: opts.applicationId } } : {}) } });
  if (other) errors.push("Another Studio application already manages this product.");
  const product = await readProduct(gql, sel.productId);
  res.product = product;
  if (!product) {
    errors.push("The Shopify product was not found.");
    return res;
  }
  if (product.status !== "DRAFT") errors.push(`The product is ${product.status}; only DRAFT products can be adopted.`);
  if (product.appMetafields.studio) {
    let marker: { applicationId?: string } = {};
    try {
      marker = JSON.parse(product.appMetafields.studio);
    } catch {
      /* unreadable marker = foreign */
    }
    if (!opts.applicationId || marker.applicationId !== opts.applicationId) errors.push("The product already carries a Studio marker from another application.");
  }
  // Already applied by this application (update / revert): the adoption-only
  // checks (designs, linked template, order history) applied at adoption time.
  const own = opts.applicationId ? await db.productApplication.findUnique({ where: { id: opts.applicationId } }) : null;
  const reapply = Boolean(own?.lastAppliedHash && own.shopifyProductId === sel.productId);
  const tpl = await db.customizerTemplate.findUnique({ where: { shop_productId: { shop, productId: sel.productId } }, include: { _count: { select: { designs: true } } } });
  if (!reapply && tpl && tpl._count.designs > 0) errors.push(`The product's customizer template has ${tpl._count.designs} saved design(s); it can't be adopted.`);
  if (!reapply && tpl && tpl.artworkVersionId) errors.push("The product's template is already linked to an artwork version.");

  // Variants: exact one-to-one match by option value (case-insensitive), nothing extra on either side.
  const productOption = product.options.find((o) => o.name.toLowerCase() === optionName.toLowerCase()) ?? (product.options.length === 1 ? product.options[0] : null);
  if (!productOption) errors.push(`The product has no "${optionName}" option.`);
  if (product.options.length !== 1) errors.push(`The product has ${product.options.length} options; Studio adopts single-option products only.`);
  let fulfillment: { variants?: Record<string, { variantCode?: string }> } = {};
  try {
    fulfillment = product.appMetafields.fulfillment ? JSON.parse(product.appMetafields.fulfillment) : {};
  } catch {
    errors.push("The product's $app:fulfillment metafield is not valid JSON.");
  }
  const used = new Set<string>();
  for (const v of chosen) {
    const want = String((v.optionValues as string[])[0] ?? v.key).toLowerCase();
    const match = product.variants.find((pv) => pv.selectedOptions.some((o) => o.value.toLowerCase() === want));
    if (!match) {
      errors.push(`The product has no "${optionDisplay(want)}" variant for base variant "${v.key}".`);
      continue;
    }
    used.add(match.id);
    if (!match.sku?.trim()) errors.push(`Variant ${match.title} has no SKU (§3.8).`);
    const code = match.sku ? fulfillment.variants?.[match.sku]?.variantCode : undefined;
    if (product.appMetafields.fulfillment && code !== v.supplierVariantCode) errors.push(`Variant ${match.title}: the supplier code in $app:fulfillment (${code ?? "none"}) differs from the base (${v.supplierVariantCode}).`);
    res.variants.push({ baseVariantId: v.id, key: v.key, optionValue: match.selectedOptions[0]?.value ?? optionDisplay(want), sku: match.sku ?? "", supplierVariantCode: v.supplierVariantCode, cost: null, weightG: null, existing: { id: match.id, price: match.price } });
  }
  const extra = product.variants.filter((pv) => !used.has(pv.id));
  if (extra.length) errors.push(`The product has variants that the selection doesn't cover: ${extra.map((v) => v.title).join(", ")}. Select exactly the product's variants.`);
  const skus = product.variants.map((v) => v.sku ?? "");
  if (new Set(skus).size !== skus.length) errors.push("Two variants of the product share a SKU.");
  const hits = await findSkus(gql, skus.filter(Boolean));
  for (const [sku, list] of hits) {
    const foreign = list.filter((h) => h.productId !== product.id);
    if (foreign.length) errors.push(`SKU ${sku} is also used by "${foreign[0].productTitle}" (§3.8).`);
  }
  const notReady = product.media.filter((m) => m.status !== "READY");
  if (notReady.length) errors.push(`${notReady.length} existing image(s) are not READY on Shopify.`);
  const otherNamespaces = [...new Set(product.metafields.map((m) => m.namespace).filter((n) => !n.startsWith("app--")))];
  if (otherNamespaces.length) warnings.push(`Metafields in other namespaces are kept unchanged: ${otherNamespaces.join(", ")}.`);
  warnings.push(`Existing prices are kept as they are (${[...new Set(product.variants.map((v) => v.price))].join(", ")}); no currency conversion.`);
  if (product.media.length) warnings.push(`${product.media.length} existing image(s) stay on the product; Studio mockups are added after them.`);

  if (!reapply) {
    res.orders = await orderHistoryCheck(gql, product.id, opts.now);
    if (res.orders.result !== "none") errors.push(`Order history: ${res.orders.result}. ${res.orders.reason}`);
  }
  return res;
}

// ---------------------------------------------------------------------------
// Payload (deterministic; its sha256 is the confirm token, §4.1 step 6)
// ---------------------------------------------------------------------------

export interface ApplyPayload {
  schema: 1;
  mode: "created" | "adopted";
  applicationId: string;
  artwork: { id: string; key: string; title: string };
  version: { id: string; version: number; productBaseId: string; productBaseKey: string; productBaseVersion: number };
  mockupTemplateId: string;
  product: { productId: string | null; title?: string; handle?: string; vendor?: string; productType?: string; optionName: string };
  variants: { baseVariantId: string; key: string; optionValue: string; sku: string; price: string | null; cost: string | null; weightG: number | null; variantGid: string | null }[];
  media: { mockupId: string; fileId: string; sha256: string; mimeType: string; alt: string }[];
  customizer: ReturnType<typeof toStorefrontConfig>;
  marker: { applicationId: string; artworkKey: string; artworkVersion: number; artworkVersionId: string; baseKey: string; baseVersion: number };
  fulfillment: Record<string, unknown>;
}

export function payloadHash(p: ApplyPayload) {
  return sha256(canonicalJson(p));
}

/** $app:fulfillment: built for created products; merged (unknown keys kept) for adopted ones. */
export function buildFulfillment(version: VersionContext, variants: ApplyPayload["variants"], existingJson: string | null) {
  const base = version.productBase;
  const areas: Record<string, { sha256: string; supplierViewId?: string | null }> = {};
  for (const t of base.productionTemplates) {
    const master = version.layers.find((l) => l.areaKey === t.areaKey && l.role === "master");
    if (master) areas[t.areaKey] = { sha256: master.file.sha256, supplierViewId: t.supplierViewId };
  }
  if (existingJson) {
    const existing = JSON.parse(existingJson) as Record<string, unknown> & { areas?: Record<string, Record<string, unknown>> };
    const mergedAreas: Record<string, Record<string, unknown>> = { ...(existing.areas ?? {}) };
    for (const [k, a] of Object.entries(areas)) mergedAreas[k] = { ...(mergedAreas[k] ?? {}), sha256: a.sha256 };
    return { ...existing, areas: mergedAreas, studio: { artworkVersionId: version.id, artworkVersion: version.version } };
  }
  return {
    supplier: base.supplier,
    productId: base.supplierProductId,
    code: base.supplierCode,
    variants: Object.fromEntries(variants.map((v) => [v.sku, { variantCode: base.variants.find((b) => b.id === v.baseVariantId)?.supplierVariantCode, cost: v.cost ? Number(v.cost) : null }])),
    areas,
    studio: { artworkVersionId: version.id, artworkVersion: version.version },
  };
}

export function buildPayload(application: Pick<ProductApplication, "id">, sel: Selection, v: ValidationResult): ApplyPayload {
  const version = v.version!;
  const optionName = sel.mode === "created" ? sel.optionName || (version.productBase.optionNames as string[])[0] || "Color" : (v.product?.options[0]?.name ?? "Color");
  const variants = v.variants.map((x) => ({
    baseVariantId: x.baseVariantId,
    key: x.key,
    optionValue: x.optionValue,
    sku: x.sku,
    price: sel.mode === "created" ? Number(sel.price).toFixed(2) : null,
    cost: x.cost,
    weightG: x.weightG,
    variantGid: x.existing?.id ?? null,
  }));
  return {
    schema: 1,
    mode: sel.mode,
    applicationId: application.id,
    artwork: { id: version.artwork.id, key: version.artwork.key, title: version.artwork.title },
    version: { id: version.id, version: version.version, productBaseId: version.productBaseId, productBaseKey: version.productBase.key, productBaseVersion: version.productBase.version },
    mockupTemplateId: sel.mockupTemplateId,
    product:
      sel.mode === "created"
        ? { productId: null, title: sel.title!.trim(), handle: sel.handle!, vendor: sel.vendor?.trim() || "Typetees", productType: sel.productType?.trim() || version.productBase.category, optionName }
        : { productId: sel.productId!, optionName },
    variants,
    media: v.mockups.map((m) => ({ mockupId: m.id, fileId: m.fileId, sha256: m.sha256, mimeType: m.mimeType, alt: `${version.artwork.title} – ${m.viewLabel} – ${optionDisplay(m.variantKey)} ${mediaTag(m.sha256)}` })),
    customizer: toStorefrontConfig(v.config!),
    marker: { applicationId: application.id, artworkKey: version.artwork.key, artworkVersion: version.version, artworkVersionId: version.id, baseKey: version.productBase.key, baseVersion: version.productBase.version },
    fulfillment: buildFulfillment(version, variants, sel.mode === "adopted" ? (v.product?.appMetafields.fulfillment ?? null) : null),
  };
}

// ---------------------------------------------------------------------------
// Prepare (DB only on our side; Shopify reads only)
// ---------------------------------------------------------------------------

export async function prepareApplication(shop: string, actor: Actor, sel: Selection, gql: StudioGql | null, opts: { applicationId?: string; now?: Date } = {}) {
  const versionRow = await db.artworkVersion.findFirst({ where: { id: sel.artworkVersionId, artwork: { shop } }, include: { productBase: true } });
  if (!versionRow) throw new ApplicationError("Artwork version not found.", "NOT_FOUND");
  const activeKey = `${versionRow.artworkId}|${versionRow.productBase.key}`;

  let app = opts.applicationId
    ? await db.productApplication.findFirst({ where: { id: opts.applicationId, shop } })
    : await db.productApplication.findFirst({ where: { shop, activeKey } });
  if (app && isTerminal(app.status)) throw new ApplicationError(`This application is ${app.status}.`, "TERMINAL");
  if (app && app.status === "applying") throw new ApplicationError("An apply job is running for this application. Wait for it to finish.", "BUSY");
  if (app && app.activeKey !== activeKey) throw new ApplicationError("This application belongs to another artwork or product base.", "MISMATCH");
  if (app && app.mode !== sel.mode) throw new ApplicationError(`This application is ${app.mode}; it can't switch to ${sel.mode}.`, "MISMATCH");
  if (app?.shopifyProductId && sel.mode === "adopted" && sel.productId !== app.shopifyProductId) throw new ApplicationError("This application already manages another product.", "MISMATCH");
  if (app?.shopifyProductId && sel.mode === "created") sel = { ...sel, productId: app.shopifyProductId };

  const validation = await validateSelection(shop, sel, gql, { applicationId: app?.id, now: opts.now });
  if (!app) {
    app = await db.productApplication.create({
      data: { shop, artworkId: versionRow.artworkId, productBaseKey: versionRow.productBase.key, mode: sel.mode, status: "draft", activeKey, selection: sel as unknown as Prisma.InputJsonValue },
    });
  }
  const version = { id: versionRow.id, version: versionRow.version, productBaseId: versionRow.productBaseId };
  if (validation.orders) {
    await recordEvent({ application: app, action: "adopt_check", result: validation.orders.result === "none" ? "ok" : "failed", actor, version, details: { orders: validation.orders, errors: validation.errors } });
  }
  if (validation.errors.length) {
    await recordEvent({ application: app, action: "prepared", result: "failed", actor, version, mockupTemplateId: sel.mockupTemplateId, error: { code: "VALIDATION", message: validation.errors.join(" | ") } });
    return { application: app, validation, payload: null, hash: null };
  }

  const payload = buildPayload(app, sel, validation);
  const hash = payloadHash(payload);
  const previous = app.preparedHash;
  app = await db.productApplication.update({
    where: { id: app.id },
    data: {
      status: "prepared",
      selection: sel as unknown as Prisma.InputJsonValue,
      preparedVersionId: version.id,
      mockupTemplateId: sel.mockupTemplateId,
      preparedPayload: payload as unknown as Prisma.InputJsonValue,
      preparedHash: hash,
      lastError: null,
      ...(sel.mode === "adopted" ? { activeProductId: sel.productId!, shopifyProductId: sel.productId!, shopifyHandle: validation.product?.handle ?? null } : {}),
    },
  });
  await recordEvent({ application: app, action: "prepared", result: "ok", actor, version, mockupTemplateId: sel.mockupTemplateId, payloadHash: hash, previousPayloadHash: previous, details: { warnings: validation.warnings, variants: payload.variants.map((v) => ({ key: v.key, sku: v.sku, variantGid: v.variantGid })), media: payload.media.length } });
  return { application: app, validation, payload, hash };
}

// ---------------------------------------------------------------------------
// Adoption backup (§3.7 Step B, A2, A5)
// ---------------------------------------------------------------------------

export type Download = (url: string) => Promise<{ ok: boolean; status: number; bytes: Buffer; contentType: string }>;

const defaultDownload: Download = async (url) => {
  const res = await fetch(url);
  return { ok: res.ok, status: res.status, bytes: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") ?? "application/octet-stream" };
};

export interface BackupDocument {
  schema: 1;
  createdAt: string;
  shop: string;
  applicationId: string;
  product: Omit<ShopifyProduct, "media" | "appMetafields"> & { fingerprint: string };
  media: (ShopifyProduct["media"][number] & { position: number; backupFileId: string; sha256: string; bytes: number })[];
  appMetafields: ShopifyProduct["appMetafields"];
  customizerTemplate: Record<string, unknown> | null;
  notBackedUp: string[];
}

/**
 * Creates the adoption backup once (never overwritten): every original image
 * downloaded into private storage, then one canonical JSON document. Checksums
 * are verified by reading back before the function returns.
 */
export async function createAdoptionBackup(shop: string, actor: Actor, applicationId: string, gql: StudioGql, download: Download = defaultDownload) {
  const app = await db.productApplication.findFirst({ where: { id: applicationId, shop } });
  if (!app || app.mode !== "adopted" || !app.shopifyProductId) throw new ApplicationError("Only adopted applications have a backup.", "INVALID");
  if (app.adoptionBackupFileId) return { fileId: app.adoptionBackupFileId, created: false };
  mockupWriteTarget(); // refuses a non-development bucket, like mockups
  const product = await readProduct(gql, app.shopifyProductId);
  if (!product) throw new ApplicationError("The product disappeared before the backup.", "NOT_FOUND");

  const media: BackupDocument["media"] = [];
  for (const [i, m] of product.media.entries()) {
    if (!m.url) throw new ApplicationError(`Image ${m.id} has no URL to back up.`, "BACKUP_FAILED");
    const got = await download(m.url);
    if (!got.ok || !got.bytes.length) throw new ApplicationError(`Could not download image ${m.id} (HTTP ${got.status}). The backup failed and nothing was changed on Shopify.`, "BACKUP_FAILED");
    const mime = got.contentType.split(";")[0].trim() || "application/octet-stream";
    let meta: { width?: number; height?: number } = {};
    try {
      meta = await sharp(got.bytes).metadata();
    } catch {
      /* non-raster media: keep bytes only */
    }
    const digest = sha256(got.bytes);
    const { file } = await storeStudioFile({ shop, kind: "studio_shopify_backup_image", bytes: got.bytes, mimeType: mime, sha256: digest, width: meta.width, height: meta.height });
    media.push({ ...m, position: i + 1, backupFileId: file.id, sha256: digest, bytes: got.bytes.length });
  }
  const tpl = await db.customizerTemplate.findUnique({ where: { shop_productId: { shop, productId: product.id } } });
  const { media: _m, appMetafields, ...rest } = product;
  void _m;
  const doc: BackupDocument = {
    schema: 1,
    createdAt: new Date().toISOString(),
    shop,
    applicationId: app.id,
    product: { ...rest, fingerprint: productFingerprint(product) },
    media,
    appMetafields,
    customizerTemplate: tpl ? { id: tpl.id, productTitle: tpl.productTitle, productHandle: tpl.productHandle, enabled: tpl.enabled, config: tpl.config, artworkVersionId: tpl.artworkVersionId, studioVariantMap: tpl.studioVariantMap } : null,
    notBackedUp: ["inventory quantities and locations", "sales channels / publications", "collections", "SEO fields", "product category", "theme template suffix", "variant images", "selling plans"],
  };
  const json = Buffer.from(canonicalJson(doc));
  const digest = sha256(json);
  const { file } = await storeStudioFile({ shop, kind: "studio_shopify_backup", bytes: json, mimeType: "application/json", sha256: digest });
  await verifyBackup(shop, file.id, digest);
  const updated = await db.productApplication.updateMany({ where: { id: app.id, adoptionBackupFileId: null }, data: { adoptionBackupFileId: file.id } });
  if (updated.count !== 1) throw new ApplicationError("Another backup was recorded at the same time. Reload and try again.", "CONFLICT");
  await recordEvent({ application: app, action: "adopt_backup", result: "ok", actor, details: { backupFileId: file.id, sha256: digest, images: media.map((m) => ({ mediaId: m.id, backupFileId: m.backupFileId, sha256: m.sha256 })), fingerprint: doc.product.fingerprint } });
  return { fileId: file.id, created: true };
}

/** Reads a backup file and checks its sha256 (and, by default, every image's). Throws on any mismatch. */
export async function verifyBackup(shop: string, fileId: string, expectedSha?: string, opts: { images?: boolean } = { images: true }) {
  const file = await db.storedFile.findFirst({ where: { id: fileId, shop, kind: "studio_shopify_backup" } });
  if (!file) throw new ApplicationError("The backup file is missing.", "BACKUP_INVALID");
  const bytes = await readFileBytes(file).catch(() => null);
  if (!bytes) throw new ApplicationError("The backup file can't be read.", "BACKUP_INVALID");
  const digest = sha256(bytes);
  if (digest !== file.sha256 || (expectedSha && digest !== expectedSha)) throw new ApplicationError("The backup file's checksum doesn't match. It may have been changed or truncated.", "BACKUP_INVALID");
  const doc = JSON.parse(bytes.toString("utf8")) as BackupDocument;
  if (opts.images) for (const m of doc.media) await verifyBackupImage(shop, m.backupFileId, m.sha256);
  return doc;
}

export async function verifyBackupImage(shop: string, fileId: string, expectedSha: string) {
  const f = await db.storedFile.findFirst({ where: { id: fileId, shop, kind: "studio_shopify_backup_image" } });
  if (!f) throw new ApplicationError(`Backup image ${fileId} is missing.`, "BACKUP_INVALID");
  const bytes = await readFileBytes(f).catch(() => null);
  if (!bytes || sha256(bytes) !== expectedSha || f.sha256 !== expectedSha) throw new ApplicationError(`Backup image ${fileId} doesn't match its checksum.`, "BACKUP_INVALID");
  return { file: f, bytes };
}

/** The sha256 recorded in the adopt_backup event (the trusted reference for verifyBackup). */
export async function recordedBackupSha(applicationId: string) {
  const ev = await db.applicationEvent.findFirst({ where: { applicationId, action: "adopt_backup", result: "ok" }, orderBy: { createdAt: "asc" } });
  return (ev?.details as { sha256?: string } | null)?.sha256 ?? null;
}

// ---------------------------------------------------------------------------
// Confirm → queue the apply job
// ---------------------------------------------------------------------------

export async function confirmApplication(shop: string, actor: Actor, applicationId: string, postedHash: string, gql: StudioGql | null, deps: { download?: Download } = {}) {
  const refusal = studioWriteRefusal(shop);
  if (refusal) throw new ApplicationError(`Shopify writes are not allowed: ${refusal}`, "REFUSED");
  const app = await db.productApplication.findFirst({ where: { id: applicationId, shop } });
  if (!app) throw new ApplicationError("Application not found.", "NOT_FOUND");
  if (!["prepared", "failed"].includes(app.status) || !app.preparedHash) throw new ApplicationError(`Nothing prepared to apply (status ${app.status}). Prepare and preview first.`, "STATE");
  if (postedHash !== app.preparedHash) throw new ApplicationError("The prepared changes are different from what you previewed. Review the preview again.", "STALE");
  const version = app.preparedVersionId ? await db.artworkVersion.findUnique({ where: { id: app.preparedVersionId } }) : null;

  if (app.mode === "adopted" && !app.adoptionBackupFileId) {
    if (!gql) throw new ApplicationError("Shopify is not reachable for the backup.", "UNAVAILABLE");
    await createAdoptionBackup(shop, actor, app.id, gql, deps.download);
  }

  const claimed = await db.productApplication.updateMany({ where: { id: app.id, status: app.status, preparedHash: postedHash }, data: { status: "applying", lastError: null } });
  if (claimed.count !== 1) throw new ApplicationError("The application changed while confirming. Reload and try again.", "CONFLICT");
  const runId = randomUUID();
  const job = await enqueue("apply_artwork", shop, { applicationId: app.id, payloadHash: postedHash, runId, actor }, { dedupeKey: `apply:${app.id}`, maxAttempts: 4 });
  const updated = await db.productApplication.update({ where: { id: app.id }, data: { jobId: job.id } });
  await recordEvent({ application: updated, action: "confirmed", result: "ok", actor, version: version ? { id: version.id, version: version.version, productBaseId: version.productBaseId } : null, payloadHash: postedHash, previousPayloadHash: app.lastAppliedHash, details: { jobId: job.id, runId } });
  return { application: updated, job };
}

// ---------------------------------------------------------------------------
// Queries for the pages
// ---------------------------------------------------------------------------

export async function listApplications(shop: string) {
  return db.productApplication.findMany({
    where: { shop },
    orderBy: { updatedAt: "desc" },
    include: { artwork: { select: { title: true, key: true } }, currentVersion: { select: { version: true } }, preparedVersion: { select: { version: true } } },
  });
}

export async function applicationDetail(shop: string, id: string) {
  const app = await db.productApplication.findFirst({
    where: { id, shop },
    include: {
      artwork: { include: { versions: { orderBy: { version: "desc" }, select: { id: true, version: true, status: true, lockedAt: true, productBaseId: true } } } },
      currentVersion: { select: { id: true, version: true } },
      previousVersion: { select: { id: true, version: true } },
      preparedVersion: { select: { id: true, version: true } },
      events: { orderBy: { createdAt: "desc" }, take: 200 },
    },
  });
  if (!app) return null;
  const job = app.jobId ? await db.job.findUnique({ where: { id: app.jobId } }) : null;
  return { app, job };
}
