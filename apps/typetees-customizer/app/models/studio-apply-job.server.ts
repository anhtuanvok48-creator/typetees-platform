// The apply_artwork job (design §4.1 step 7, §4.2, decision I5).
//
// Order of execution (I7: the creating productSet carries no files, mockups
// are appended afterwards), with the design's step names:
//   S1 lock & re-validate → S2 drift + SKU check → S4 productSet, DRAFT
//   → S3 append mockups → S5 template (DB tx) → S6 metafields → S7 tag
//   → S8 read back & verify → applied
//
// Write-ahead: every Shopify-writing step records `<step> started` before the
// call and `<step> ok` after it, both keyed by the run id. A retry of the same
// run skips steps that have `ok`; a step with `started` but no `ok` re-reads
// Shopify before doing anything (S3: missing media only; S4: find the product
// by id, or by handle + marker).
//
// Logic errors (validation, conflict, SKU, verification) end the run without
// an automatic retry. Network/Shopify errors are rethrown so the queue retries
// with backoff; after the last attempt the application becomes `failed`.

import type { ProductApplication } from "@prisma/client";
import db from "../db.server";
import { readTemplateConfig, toStorefrontConfig, defaultTemplateConfig } from "../customizer/schema";
import { canonicalJson } from "./snapshots.server";
import { getFileById, readFileBytes } from "./files.server";
import { applyArtworkVersionToTemplate } from "./studio.server";
import { upsertTemplate } from "./templates.server";
import { unauthenticated } from "../shopify.server";
import { studioGql, ShopifyApiError, type StudioGql } from "../studio/shopify/admin.server";
import { StudioWriteRefused, studioWriteRefusal } from "../studio/shopify/guard.server";
import {
  appendMedia,
  findSkus,
  mediaTag,
  metafieldsSet,
  productFingerprint,
  productIdByHandle,
  productSetWithoutFiles,
  readProduct,
  tagsAdd,
  type ProductSetInput,
  type ShopifyProduct,
  type UploadFetch,
} from "../studio/shopify/product.server";
import { ApplicationError, recordEvent, validateSelection, buildPayload, payloadHash, type Actor, type ApplyPayload, type Selection } from "./studio-applications.server";

export interface ApplyJobPayload {
  applicationId: string;
  payloadHash: string;
  runId: string;
  actor?: Actor;
}

export interface ApplyDeps {
  gql?: StudioGql;
  uploadFetch?: UploadFetch;
  now?: Date;
}

/** A failure that must not be retried automatically. */
class Halt extends Error {
  constructor(
    message: string,
    readonly status: "failed" | "conflict",
    readonly code: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

type Step = "S1" | "S2" | "S3" | "S4" | "S5" | "S6" | "S7" | "S8";

export async function applyArtworkJob(shop: string, raw: Record<string, unknown>, deps: ApplyDeps = {}) {
  const job = raw as unknown as ApplyJobPayload;
  const actor: Actor = { type: "job", ...(job.actor?.staffUserId ? { staffUserId: job.actor.staffUserId } : {}) };
  let app = await db.productApplication.findFirst({ where: { id: String(job.applicationId ?? ""), shop } });
  if (!app) return; // purged
  if (app.status !== "applying" || app.preparedHash !== job.payloadHash) {
    await recordEvent({ application: app, action: "apply", step: "S1", result: "skipped", actor, payloadHash: job.payloadHash, details: { reason: `status ${app.status}, prepared ${app.preparedHash?.slice(0, 12) ?? "none"}` }, dedupeKey: `run:${job.runId}:skipped` });
    return;
  }
  const payload = app.preparedPayload as unknown as ApplyPayload;
  const version = { id: payload.version.id, version: payload.version.version, productBaseId: payload.version.productBaseId };
  const base = { application: app, actor, version, mockupTemplateId: payload.mockupTemplateId, payloadHash: job.payloadHash, previousPayloadHash: app.lastAppliedHash };
  const key = (step: Step, phase: string) => `run:${job.runId}:${step}:${phase}`;
  const done = async (step: Step) => Boolean(await db.applicationEvent.findUnique({ where: { dedupeKey: key(step, "ok") } }));
  const started = async (step: Step) => Boolean(await db.applicationEvent.findUnique({ where: { dedupeKey: key(step, "started") } }));
  const begin = (step: Step, details: Record<string, unknown> = {}) => recordEvent({ ...base, application: app!, action: "apply", step, result: "info", details: { phase: "started", ...details }, dedupeKey: key(step, "started") });
  const ok = (step: Step, details: Record<string, unknown> = {}, t0 = Date.now()) => recordEvent({ ...base, application: app!, action: "apply", step, result: "ok", details, durationMs: Date.now() - t0, dedupeKey: key(step, "ok") });
  let current: Step = "S1";

  try {
    // ----- S1 lock & re-validate --------------------------------------------------
    current = "S1";
    const refusal = studioWriteRefusal(shop);
    if (refusal) throw new Halt(`Shopify write refused: ${refusal}`, "failed", "REFUSED");
    const gql = deps.gql ?? studioGql(shop, (await unauthenticated.admin(shop)).admin.graphql);
    if (!(await done("S1"))) {
      const t0 = Date.now();
      await begin("S1");
      const sel = app.selection as unknown as Selection;
      // Shopify-side checks run in S2 against the live product; here: DB rules + payload unchanged.
      const v = await validateSelection(shop, { ...sel, mode: sel.mode }, null, { applicationId: app.id });
      const dbErrors = v.errors.filter((e) => !/Shopify is not reachable/.test(e));
      if (sel.mode === "created" && dbErrors.length) throw new Halt(dbErrors.join(" | "), "failed", "VALIDATION");
      if (sel.mode === "created") {
        const again = payloadHash(buildPayload(app, sel, v));
        if (again !== job.payloadHash) throw new Halt("The data behind the prepared changes has changed since the preview. Prepare again.", "failed", "STALE");
      }
      await ok("S1", {}, t0);
    }

    // ----- S2 drift + SKU check --------------------------------------------------
    current = "S2";
    let product: ShopifyProduct | null = app.shopifyProductId ? await readProduct(gql, app.shopifyProductId) : null;
    if (!(await done("S2"))) {
      const t0 = Date.now();
      await begin("S2");
      if (app.shopifyProductId && !product) throw new Halt("The Shopify product no longer exists.", "failed", "PRODUCT_GONE");
      if (product) {
        if (product.status !== "DRAFT") throw new Halt(`The product is ${product.status}. Studio only writes to DRAFT products in Milestone 6.`, "conflict", "NOT_DRAFT");
        const expected = await expectedFingerprint(app);
        const fp = productFingerprint(product);
        if (expected && expected !== fp && !(await done("S4"))) {
          throw new Halt("The product was changed outside Studio since Studio last wrote it. Review the conflict first.", "conflict", "DRIFT", { expected, actual: fp });
        }
        if (app.mode === "adopted") {
          const sel = app.selection as unknown as Selection;
          const v = await validateSelection(shop, sel, gql, { applicationId: app.id, now: deps.now });
          if (v.errors.length) throw new Halt(v.errors.join(" | "), "failed", "VALIDATION");
          if (payloadHash(buildPayload(app, sel, v)) !== job.payloadHash) throw new Halt("The product or artwork changed since the preview. Prepare again.", "failed", "STALE");
        }
      }
      const hits = await findSkus(gql, payload.variants.map((x) => x.sku));
      for (const [sku, list] of hits) {
        const foreign = list.filter((h) => h.productId !== (app!.shopifyProductId ?? ""));
        if (foreign.length) throw new Halt(`SKU ${sku} is used by "${foreign[0].productTitle}".`, "failed", "SKU_TAKEN");
      }
      await ok("S2", {}, t0);
    }

    // ----- S4 productSet DRAFT (never files) ---------------------------------------
    current = "S4";
    if (!(await done("S4"))) {
      const t0 = Date.now();
      if ((await started("S4")) && app.mode === "created" && !app.shopifyProductId) {
        // A lost response: find the product by handle + marker before creating again.
        const found = await productIdByHandle(gql, payload.product.handle!);
        if (found) {
          const p = await readProduct(gql, found);
          const marker = safeJson(p?.appMetafields.studio ?? null) as { applicationId?: string } | null;
          if (marker?.applicationId === app.id || p?.handle === payload.product.handle) app = await setProduct(app, found, p?.handle ?? null);
        }
      }
      await begin("S4");
      const input = productSetInput(app, payload, product);
      if (input) {
        const res = await productSetWithoutFiles(shop, gql, input, app.shopifyProductId ?? undefined);
        if (!app.shopifyProductId) app = await setProduct(app, res.id, res.handle);
        const variantMap: Record<string, string> = {};
        for (const x of payload.variants) {
          const gid = res.variants.nodes.find((n) => n.sku === x.sku)?.id ?? x.variantGid;
          if (!gid) throw new ShopifyApiError(`Variant with SKU ${x.sku} was not returned by Shopify.`, "VARIANT_MISSING");
          variantMap[gid] = x.baseVariantId;
        }
        app = await db.productApplication.update({ where: { id: app.id }, data: { variantMap } });
        await ok("S4", { productId: res.id, variantMap, sent: Object.keys(input) }, t0);
      } else {
        const variantMap = Object.fromEntries(payload.variants.map((x) => [x.variantGid!, x.baseVariantId]));
        app = await db.productApplication.update({ where: { id: app.id }, data: { variantMap } });
        await ok("S4", { productId: app.shopifyProductId, sent: [], reason: "nothing to change on the product (adopted, no variant changes)" }, t0);
      }
    }
    const productId = app.shopifyProductId!;

    // ----- S3 append mockups (only missing tags) -------------------------------------
    current = "S3";
    if (!(await done("S3"))) {
      const t0 = Date.now();
      await begin("S3");
      product = await readProduct(gql, productId);
      if (!product) throw new Halt("The product disappeared during apply.", "failed", "PRODUCT_GONE");
      const mediaMap = { ...((app.mediaMap as Record<string, { mediaGid: string; sha256: string }>) ?? {}) };
      const present = (sha: string) => product!.media.filter((m) => (m.alt ?? "").includes(mediaTag(sha)));
      const missing = payload.media.filter((m) => present(m.sha256).length === 0);
      const failedMedia = product.media.filter((m) => m.status === "FAILED" && payload.media.some((x) => (m.alt ?? "").includes(mediaTag(x.sha256))));
      if (failedMedia.length) throw new Halt(`Shopify could not process image(s) ${failedMedia.map((m) => m.id).join(", ")}. They were left in place.`, "failed", "MEDIA_FAILED");
      const uploads = [];
      for (const m of missing) {
        const file = await getFileById(m.fileId);
        if (!file || file.shop !== shop) throw new Halt(`Mockup file ${m.fileId} is missing.`, "failed", "FILE_MISSING");
        const bytes = await readFileBytes(file);
        if (!bytes) throw new Halt(`Mockup file ${m.fileId} can't be read from storage.`, "failed", "FILE_MISSING");
        uploads.push({ filename: `${payload.artwork.key}-${m.mockupId}.${file.mimeType === "image/jpeg" ? "jpg" : "png"}`, mimeType: file.mimeType, bytes, alt: m.alt });
      }
      if (uploads.length) await appendMedia(shop, gql, productId, uploads, deps.uploadFetch);
      // Map the media now on the product (by tag).
      const after = uploads.length ? await readProduct(gql, productId) : product;
      const duplicates: string[] = [];
      for (const m of payload.media) {
        const matches = after!.media.filter((x) => (x.alt ?? "").includes(mediaTag(m.sha256)));
        if (!matches.length) throw new ShopifyApiError(`Mockup ${m.mockupId} is not on the product after the upload.`, "MEDIA_MISSING");
        if (matches.length > 1) duplicates.push(...matches.slice(1).map((x) => x.id));
        mediaMap[m.mockupId] = { mediaGid: matches[0].id, sha256: m.sha256 };
      }
      app = await db.productApplication.update({ where: { id: app.id }, data: { mediaMap } });
      if (duplicates.length) await recordEvent({ ...base, application: app, action: "duplicate_media", result: "info", details: { mediaIds: duplicates, note: "Kept; Studio never removes media from this path." } });
      await ok("S3", { appended: uploads.length, skipped: payload.media.length - uploads.length }, t0);
    }

    // ----- S5 template (one DB transaction inside applyArtworkVersionToTemplate) ----
    current = "S5";
    if (!(await done("S5"))) {
      const t0 = Date.now();
      await begin("S5");
      let template = await db.customizerTemplate.findUnique({ where: { shop_productId: { shop, productId } } });
      if (!template) {
        await upsertTemplate(shop, { id: productId, title: payload.product.title ?? product?.title ?? productId, handle: app.shopifyHandle ?? undefined }, { ...defaultTemplateConfig(), enabled: true, areas: [] });
        template = await db.customizerTemplate.findUnique({ where: { shop_productId: { shop, productId } } });
      }
      const result = await applyArtworkVersionToTemplate({ shop, templateId: template!.id, artworkVersionId: payload.version.id, variantMap: app.variantMap as Record<string, string> });
      app = await db.productApplication.update({
        where: { id: app.id },
        data: {
          templateId: template!.id,
          previousVersionId: app.currentVersionId && app.currentVersionId !== payload.version.id ? app.currentVersionId : app.previousVersionId,
          currentVersionId: payload.version.id,
        },
      });
      await ok("S5", { templateId: result.template.id }, t0);
    }

    // ----- S6 metafields (one metafieldsSet call) --------------------------------------
    current = "S6";
    const template = await db.customizerTemplate.findUnique({ where: { shop_productId: { shop, productId } } });
    const storefront = toStorefrontConfig(readTemplateConfig(template!.config));
    if (!(await done("S6"))) {
      const t0 = Date.now();
      await begin("S6");
      await metafieldsSet(shop, gql, productId, [
        { key: "customizer", value: storefront },
        { key: "studio", value: payload.marker },
        { key: "fulfillment", value: payload.fulfillment },
      ]);
      await ok("S6", {}, t0);
    }

    // ----- S7 tag -------------------------------------------------------------------
    current = "S7";
    if (!(await done("S7"))) {
      const t0 = Date.now();
      await begin("S7");
      await tagsAdd(shop, gql, productId, ["customizable"]);
      await ok("S7", {}, t0);
    }

    // ----- S8 read back & verify ------------------------------------------------------
    current = "S8";
    const t0 = Date.now();
    await begin("S8");
    const final = await readProduct(gql, productId);
    if (!final) throw new Halt("The product disappeared before verification.", "failed", "PRODUCT_GONE");
    const problems = verify(final, payload, storefront, app);
    if (problems.length) throw new Halt(`Verification failed: ${problems.join("; ")}`, "failed", "VERIFICATION", { problems });
    const fp = productFingerprint(final);
    app = await db.productApplication.update({
      where: { id: app.id },
      data: { status: "applied", lastAppliedHash: job.payloadHash, lastShopifyFingerprint: fp, lastShopifyUpdatedAt: new Date(final.updatedAt), shopifyHandle: final.handle, appliedAt: new Date(), lastError: null },
    });
    // A compact snapshot of the managed fields, so a later conflict can name what changed.
    const snapshot = {
      title: final.title,
      handle: final.handle,
      status: final.status,
      variants: final.variants.map((v) => ({ id: v.id, sku: v.sku, price: v.price, selectedOptions: v.selectedOptions })),
      media: final.media.map((m) => ({ id: m.id })),
      appMetafields: final.appMetafields,
    };
    await ok("S8", { fingerprint: fp, updatedAt: final.updatedAt, snapshot }, t0);
    await recordEvent({ ...base, application: app, action: "applied", result: "ok", details: { productId, runId: job.runId } });
  } catch (err) {
    if (err instanceof Halt || err instanceof StudioWriteRefused || err instanceof ApplicationError) {
      const status = err instanceof Halt ? err.status : "failed";
      const code = err instanceof Halt ? err.code : err instanceof ApplicationError ? err.code : "REFUSED";
      await db.productApplication.update({ where: { id: app.id }, data: { status, lastError: err.message.slice(0, 2000) } });
      await recordEvent({ ...base, application: app, action: status === "conflict" ? "conflict" : "apply", step: current, result: status === "conflict" ? "conflict" : "failed", error: { code, message: err.message }, details: err instanceof Halt ? err.details : {} });
      return;
    }
    // Retryable: record, then let the queue retry. On the last attempt, mark failed.
    const message = err instanceof Error ? err.message : String(err);
    const jobRow = app.jobId ? await db.job.findUnique({ where: { id: app.jobId } }) : null;
    const last = !jobRow || jobRow.attempts >= jobRow.maxAttempts;
    await recordEvent({ ...base, application: app, action: "apply", step: current, result: "failed", error: { code: err instanceof ShopifyApiError ? err.code : "ERROR", message, userErrors: err instanceof ShopifyApiError ? err.userErrors : undefined }, details: { willRetry: !last } });
    if (last) {
      await db.productApplication.update({ where: { id: app.id }, data: { status: "failed", lastError: message.slice(0, 2000) } });
      return;
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------

async function setProduct(app: ProductApplication, productId: string, handle: string | null) {
  return db.productApplication.update({ where: { id: app.id }, data: { shopifyProductId: productId, activeProductId: productId, shopifyHandle: handle } });
}

function safeJson(s: string | null) {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/** Fingerprint Studio expects to find: its last write, or (first adoption) the backup's. */
async function expectedFingerprint(app: ProductApplication) {
  if (app.lastShopifyFingerprint) return app.lastShopifyFingerprint;
  if (app.mode !== "adopted") return null;
  const ev = await db.applicationEvent.findFirst({ where: { applicationId: app.id, action: "adopt_backup", result: "ok" }, orderBy: { createdAt: "asc" } });
  return (ev?.details as { fingerprint?: string } | null)?.fingerprint ?? null;
}

/**
 * The productSet input for S4, or null when nothing needs to change.
 * Created: the full product (title, handle, options, variants, DRAFT).
 * Adopted: never files; no variants key unless a variant field changed (I11);
 * in Milestone 6 adoption never changes variant fields, so this is null.
 */
export function productSetInput(app: Pick<ProductApplication, "mode" | "shopifyProductId">, payload: ApplyPayload, product: ShopifyProduct | null): ProductSetInput | null {
  if (payload.mode === "adopted") {
    if (!product) return null;
    const changed = payload.variants.filter((x) => {
      const pv = product.variants.find((v) => v.id === x.variantGid);
      return !pv || pv.sku !== x.sku;
    });
    if (!changed.length) return null;
    // A4 case (b): the complete list by id, SKUs byte-identical to Shopify's.
    return {
      variants: product.variants.map((v) => ({ id: v.id, optionValues: v.selectedOptions.map((o) => ({ optionName: o.name, name: o.value })), sku: v.sku ?? "" })),
    };
  }
  const existingByOption = new Map((product?.variants ?? []).map((v) => [v.selectedOptions[0]?.value ?? "", v.id]));
  return {
    title: payload.product.title,
    handle: payload.product.handle,
    status: "DRAFT",
    vendor: payload.product.vendor,
    productType: payload.product.productType,
    // Tags only when creating: productSet replaces the whole tag list (S7 adds "customizable").
    ...(product ? {} : { tags: ["customizable"] }),
    productOptions: [{ name: payload.product.optionName, values: payload.variants.map((x) => ({ name: x.optionValue })) }],
    variants: payload.variants.map((x) => ({
      ...(existingByOption.get(x.optionValue) ? { id: existingByOption.get(x.optionValue) } : {}),
      optionValues: [{ optionName: payload.product.optionName, name: x.optionValue }],
      sku: x.sku,
      price: x.price ?? undefined,
      inventoryPolicy: "CONTINUE" as const,
      inventoryItem: { tracked: false, requiresShipping: true, ...(x.cost ? { cost: x.cost } : {}), ...(x.weightG ? { measurement: { weight: { value: x.weightG, unit: "GRAMS" as const } } } : {}) },
    })),
    metafields: [{ namespace: "$app", key: "studio", type: "json", value: JSON.stringify(payload.marker) }],
  };
}

export function verify(p: ShopifyProduct, payload: ApplyPayload, storefront: unknown, app: Pick<ProductApplication, "id" | "mediaMap">) {
  const problems: string[] = [];
  if (p.status !== "DRAFT") problems.push(`status is ${p.status}`);
  if (payload.mode === "created") {
    if (p.title !== payload.product.title) problems.push("title differs");
    if (p.handle !== payload.product.handle) problems.push(`handle is ${p.handle}`);
    if (p.variants.length !== payload.variants.length) problems.push(`${p.variants.length} variants on Shopify, ${payload.variants.length} expected`);
  }
  for (const x of payload.variants) {
    const v = p.variants.find((pv) => pv.sku === x.sku);
    if (!v) problems.push(`variant ${x.sku} missing`);
    else if (x.price && Number(v.price) !== Number(x.price)) problems.push(`price of ${x.sku} is ${v.price}`);
  }
  const mediaMap = app.mediaMap as Record<string, { mediaGid: string }>;
  for (const m of payload.media) {
    const id = mediaMap[m.mockupId]?.mediaGid;
    const media = p.media.find((x) => x.id === id);
    if (!media) problems.push(`mockup ${m.mockupId} not on the product`);
    else if (media.status === "FAILED") problems.push(`mockup ${m.mockupId} failed processing on Shopify`);
  }
  if (canonicalJson(safeJson(p.appMetafields.customizer)) !== canonicalJson(storefront)) problems.push("$app:customizer differs");
  const marker = safeJson(p.appMetafields.studio) as { applicationId?: string; artworkVersionId?: string } | null;
  if (marker?.applicationId !== app.id || marker?.artworkVersionId !== payload.version.id) problems.push("$app:studio marker differs");
  if (canonicalJson(safeJson(p.appMetafields.fulfillment)) !== canonicalJson(payload.fulfillment)) problems.push("$app:fulfillment differs");
  if (!p.tags.includes("customizable")) problems.push("tag customizable missing");
  return problems;
}
