// Milestone 6 operations after an apply (design §3.6, §3.7, §4.2, A2–A5):
// webhooks (products/update, products/delete), conflict resolution, detach,
// discard draft, Data restore and Re-upload original image, and the
// "Studio-managed template" guard for the Customizer editor (§5.2).
//
// Webhook handlers never write to Shopify. Every Shopify write here goes
// through app/studio/shopify/product.server.ts, which checks the write guard.

import type { ProductApplication } from "@prisma/client";
import { Prisma } from "@prisma/client";
import db from "../db.server";
import { readTemplateConfig, toStorefrontConfig } from "../customizer/schema";
import { canonicalJson } from "./snapshots.server";
import type { StudioGql } from "../studio/shopify/admin.server";
import { studioWriteRefusal } from "../studio/shopify/guard.server";
import {
  appendMedia,
  appMetafieldHashes,
  fingerprintDiff,
  managedSnapshot,
  isStudioOwned,
  metafieldsDelete,
  metafieldsSet,
  orderHistoryCheck,
  deleteProduct,
  productFingerprint,
  productSetWithoutFiles,
  readProduct,
  type ProductSetInput,
  type ShopifyProduct,
} from "../studio/shopify/product.server";
import { ApplicationError, isTerminal, recordEvent, recordedBackupSha, redact, verifyBackup, verifyBackupImage, type Actor, type BackupDocument } from "./studio-applications.server";

const webhookActor: Actor = { type: "webhook" };

async function load(shop: string, id: string) {
  const app = await db.productApplication.findFirst({ where: { id, shop } });
  if (!app) throw new ApplicationError("Application not found.", "NOT_FOUND");
  return app;
}

function requireWrites(shop: string) {
  const refusal = studioWriteRefusal(shop);
  if (refusal) throw new ApplicationError(`Shopify writes are not allowed: ${refusal}`, "REFUSED");
}

// ---------------------------------------------------------------------------
// Webhooks (§3.6, A5)
// ---------------------------------------------------------------------------

export interface ProductWebhook {
  webhookId: string | null;
  productId: string; // gid
  updatedAt?: string | null;
}

/** The application that manages (or managed) this product: active first, then the latest terminal one. */
async function applicationForProduct(shop: string, productId: string) {
  return (
    (await db.productApplication.findFirst({ where: { shop, activeProductId: productId } })) ??
    (await db.productApplication.findFirst({ where: { shop, shopifyProductId: productId }, orderBy: { updatedAt: "desc" } }))
  );
}

const webhookKey = (topic: string, id: string | null) => (id ? `webhook:${topic}:${id}` : undefined);

export async function handleProductUpdate(shop: string, hook: ProductWebhook, gql: StudioGql | null) {
  const app = await applicationForProduct(shop, hook.productId);
  if (!app) return { result: "no_application" as const };
  const dedupeKey = webhookKey("products/update", hook.webhookId);
  if (dedupeKey && (await db.applicationEvent.findUnique({ where: { dedupeKey } }))) return { result: "duplicate" as const };
  const ev = (action: string, result: "info" | "conflict" | "skipped", details: Record<string, unknown> = {}) =>
    recordEvent({ application: app, action, result, actor: webhookActor, details: { webhookId: hook.webhookId, updatedAt: hook.updatedAt, ...details }, dedupeKey });

  if (app.status === "detached" || app.status === "discarded") {
    await ev("ignored_detached", "skipped");
    return { result: "ignored_detached" as const };
  }
  if (app.status === "deleted") {
    await ev("ignored_deleted", "skipped");
    return { result: "ignored_deleted" as const };
  }
  if (app.status === "applying") {
    await ev("external_change_deferred", "info", { reason: "An apply job is running; its verify step decides." });
    return { result: "deferred" as const };
  }
  if (!app.lastShopifyFingerprint) {
    await ev("external_change_ignored", "skipped", { reason: "Nothing applied yet." });
    return { result: "not_applied" as const };
  }
  if (hook.updatedAt && app.lastShopifyUpdatedAt && new Date(hook.updatedAt) <= app.lastShopifyUpdatedAt) {
    await ev("own_write", "skipped");
    return { result: "own_write" as const };
  }
  if (!gql) {
    await ev("external_change_unchecked", "info", { reason: "Admin API unavailable" });
    return { result: "unchecked" as const };
  }
  const product = await readProduct(gql, hook.productId);
  if (!product) {
    await ev("external_change_unchecked", "info", { reason: "Product not readable (deleted?)" });
    return { result: "unchecked" as const };
  }
  const fp = productFingerprint(product);
  if (fp === app.lastShopifyFingerprint) {
    await ev("external_change_none", "skipped", { reason: "Managed fields unchanged" });
    return { result: "unchanged" as const };
  }
  const changed = await changedFields(app, product);
  // Conditional: never overrides a state set concurrently (e.g. a job that just started).
  const updated = await db.productApplication.updateMany({ where: { id: app.id, status: { in: ["applied", "failed", "prepared", "conflict"] } }, data: { status: "conflict", lastError: `Changed in Shopify: ${changed.join(", ")}` } });
  await ev("external_change", "conflict", { fields: changed, fingerprint: fp, statusChanged: updated.count === 1 });
  return { result: "conflict" as const, fields: changed };
}

/** Field names that differ from what Studio last wrote (best effort: from the last verify snapshot). */
async function changedFields(app: ProductApplication, product: ShopifyProduct) {
  // The latest record of what Studio accepted as the product's state: the last verified apply or an accepted conflict.
  const lastVerify = await db.applicationEvent.findFirst({
    where: { applicationId: app.id, OR: [{ step: "S8", result: "ok" }, { action: "conflict_accepted", result: "ok" }] },
    orderBy: { createdAt: "desc" },
  });
  const snap = (lastVerify?.details as { snapshot?: ShopifyProduct & { appMetafieldHashes?: Record<string, string | null> } } | null)?.snapshot;
  if (!snap) return ["managed fields (title, handle, status, variants, media or $app metafields)"];
  // Metafields are compared by hash (current snapshots) or in the same redacted form the log stored (older ones).
  const current = snap.appMetafieldHashes
    ? { ...product, appMetafields: appMetafieldHashes(product.appMetafields) }
    : { ...product, appMetafields: redact(product.appMetafields) };
  const before = { ...snap, appMetafields: snap.appMetafieldHashes ?? snap.appMetafields } as ShopifyProduct;
  return fingerprintDiff(before, current as ShopifyProduct);
}

export async function handleProductDelete(shop: string, hook: ProductWebhook) {
  const app = await applicationForProduct(shop, hook.productId);
  if (!app) return { result: "no_application" as const };
  const dedupeKey = webhookKey("products/delete", hook.webhookId);
  if (dedupeKey && (await db.applicationEvent.findUnique({ where: { dedupeKey } }))) return { result: "duplicate" as const };
  if (isTerminal(app.status)) {
    await recordEvent({ application: app, action: app.status === "detached" ? "ignored_detached" : "ignored_deleted", result: "skipped", actor: webhookActor, details: { webhookId: hook.webhookId, topic: "products/delete" }, dedupeKey });
    return { result: "ignored" as const };
  }
  await db.productApplication.update({ where: { id: app.id }, data: { status: "deleted", activeKey: null, activeProductId: null, lastError: "The product was deleted in Shopify." } });
  await recordEvent({ application: app, action: "deleted", result: "info", actor: webhookActor, details: { webhookId: hook.webhookId }, dedupeKey });
  return { result: "deleted" as const };
}

// ---------------------------------------------------------------------------
// Conflict resolution (§3.6 step 5)
// ---------------------------------------------------------------------------

/** "Accept Shopify changes": keep managing, with the current fingerprint, only if the managed metafields are intact. */
export async function acceptShopifyChanges(shop: string, actor: Actor, id: string, gql: StudioGql) {
  const app = await load(shop, id);
  if (app.status !== "conflict") throw new ApplicationError("There is no conflict to resolve.", "STATE");
  if (!app.shopifyProductId) throw new ApplicationError("No product.", "STATE");
  const product = await readProduct(gql, app.shopifyProductId);
  if (!product) throw new ApplicationError("The product no longer exists.", "PRODUCT_GONE");
  const problems = await managedMetafieldProblems(app, product);
  if (problems.length) throw new ApplicationError(`Can't accept: ${problems.join("; ")}. Overwrite (re-apply) or detach instead.`, "METAFIELDS_CHANGED", problems);
  if (product.status !== "DRAFT") throw new ApplicationError(`The product is ${product.status}; Studio only manages DRAFT products in Milestone 6. Detach instead.`, "NOT_DRAFT");
  const fp = productFingerprint(product);
  await db.productApplication.update({ where: { id: app.id }, data: { status: app.lastAppliedHash ? "applied" : "prepared", lastShopifyFingerprint: fp, lastShopifyUpdatedAt: new Date(product.updatedAt), lastError: null } });
  await recordEvent({ application: app, action: "conflict_accepted", result: "ok", actor, details: { fingerprint: fp, previousFingerprint: app.lastShopifyFingerprint, snapshot: managedSnapshot(product) } });
}

async function managedMetafieldProblems(app: ProductApplication, product: ShopifyProduct) {
  const problems: string[] = [];
  let marker: { applicationId?: string } | null = null;
  try {
    marker = product.appMetafields.studio ? JSON.parse(product.appMetafields.studio) : null;
  } catch {
    /* unreadable */
  }
  if (marker?.applicationId !== app.id) problems.push("the $app:studio marker is missing or names another application");
  const tpl = app.templateId ? await db.customizerTemplate.findUnique({ where: { id: app.templateId } }) : null;
  if (tpl) {
    let current: unknown = null;
    try {
      current = product.appMetafields.customizer ? JSON.parse(product.appMetafields.customizer) : null;
    } catch {
      /* unreadable */
    }
    if (canonicalJson(current) !== canonicalJson(toStorefrontConfig(readTemplateConfig(tpl.config)))) problems.push("$app:customizer was changed");
  }
  if (!product.appMetafields.fulfillment) problems.push("$app:fulfillment is missing");
  return problems;
}

/**
 * "Overwrite Shopify changes": the next apply may write over the changes.
 * It records the current fingerprint as the expected one and returns the
 * application to `prepared`; the person still confirms the apply itself.
 */
export async function overwriteShopifyChanges(shop: string, actor: Actor, id: string, gql: StudioGql, typed: string) {
  const app = await load(shop, id);
  if (app.status !== "conflict") throw new ApplicationError("There is no conflict to resolve.", "STATE");
  if (typed.trim() !== "OVERWRITE") throw new ApplicationError('Type OVERWRITE to confirm.', "CONFIRMATION");
  const product = app.shopifyProductId ? await readProduct(gql, app.shopifyProductId) : null;
  if (!product) throw new ApplicationError("The product no longer exists.", "PRODUCT_GONE");
  if (product.status !== "DRAFT") throw new ApplicationError(`The product is ${product.status}; Studio only writes to DRAFT products.`, "NOT_DRAFT");
  const fp = productFingerprint(product);
  await db.productApplication.update({ where: { id: app.id }, data: { status: app.preparedHash ? "prepared" : "applied", lastShopifyFingerprint: fp, lastShopifyUpdatedAt: new Date(product.updatedAt) } });
  await recordEvent({ application: app, action: "conflict_overwrite", result: "ok", actor, details: { acceptedFingerprint: fp, previousFingerprint: app.lastShopifyFingerprint } });
}

// ---------------------------------------------------------------------------
// Detach (DB only) and discard (created drafts only)
// ---------------------------------------------------------------------------

/**
 * Stops managing the product. Nothing is written to Shopify: the product, its
 * images and metafields stay as they are. The template is released for the
 * Customizer editor; designs keep their snapshots.
 */
export async function detachApplication(shop: string, actor: Actor, id: string) {
  const app = await load(shop, id);
  if (isTerminal(app.status)) throw new ApplicationError(`The application is already ${app.status}.`, "TERMINAL");
  if (app.status === "applying") throw new ApplicationError("An apply job is running. Wait for it to finish.", "BUSY");
  await db.$transaction(async (tx) => {
    await tx.productApplication.update({ where: { id: app.id }, data: { status: "detached", activeKey: null, activeProductId: null } });
    if (app.templateId) await tx.customizerTemplate.update({ where: { id: app.templateId }, data: { artworkVersionId: null, studioVariantMap: Prisma.DbNull } });
    await recordEvent({ application: app, action: "detached", result: "ok", actor, details: { productId: app.shopifyProductId, note: "No Shopify write; product, images and metafields unchanged." } }, tx);
  });
}

/** Whether "Discard draft" is allowed, with the reasons when not (read only). */
export async function discardCheck(shop: string, id: string, gql: StudioGql) {
  const app = await load(shop, id);
  const reasons: string[] = [];
  const refusal = studioWriteRefusal(shop);
  if (refusal) reasons.push(refusal);
  if (app.mode !== "created") reasons.push("Only products Studio created can be discarded. Adopted products use Data restore or Detach.");
  if (isTerminal(app.status)) reasons.push(`The application is ${app.status}.`);
  if (app.status === "applying") reasons.push("An apply job is running.");
  let product: ShopifyProduct | null = null;
  let orders = null;
  if (app.shopifyProductId && !reasons.length) {
    product = await readProduct(gql, app.shopifyProductId);
    if (product) {
      if (product.status !== "DRAFT") reasons.push(`The product is ${product.status}.`);
      let marker: { applicationId?: string } | null = null;
      try {
        marker = product.appMetafields.studio ? JSON.parse(product.appMetafields.studio) : null;
      } catch {
        /* unreadable */
      }
      if (marker?.applicationId !== app.id) reasons.push("The product's Studio marker doesn't name this application.");
      orders = await orderHistoryCheck(gql, product.id);
      if (orders.result !== "none") reasons.push(`Order history: ${orders.result}. ${orders.reason}`);
      const foreign = product.media.filter((m) => !isStudioOwned(m, app.mediaMap as Record<string, { mediaGid: string; sha256: string }>));
      if (foreign.length) reasons.push(`${foreign.length} image(s) on the product were not added by Studio; deleting the product would delete them.`);
    }
  }
  const designs = app.templateId ? await db.design.count({ where: { templateId: app.templateId } }) : 0;
  if (designs) reasons.push(`${designs} customer design(s) were saved on this product.`);
  return { app, product, orders, reasons, designs };
}

/** "Discard draft": deletes a Studio-created DRAFT product (C1, D4). Typed confirmation: the product handle. */
export async function discardDraft(shop: string, actor: Actor, id: string, gql: StudioGql, typed: string) {
  requireWrites(shop);
  const { app, product, reasons, orders } = await discardCheck(shop, id, gql);
  if (reasons.length) throw new ApplicationError(`Can't discard: ${reasons.join(" ")}`, "REFUSED", reasons);
  if (product && typed.trim() !== product.handle) throw new ApplicationError(`Type the product handle (${product.handle}) to confirm.`, "CONFIRMATION");
  await recordEvent({ application: app, action: "discard", step: "delete", result: "info", actor, details: { phase: "started", productId: app.shopifyProductId, orders } });
  if (product) await deleteProduct(shop, gql, product.id);
  await db.$transaction(async (tx) => {
    if (app.templateId) await tx.customizerTemplate.delete({ where: { id: app.templateId } });
    await tx.productApplication.update({ where: { id: app.id }, data: { status: "discarded", activeKey: null, activeProductId: null, templateId: null } });
    await recordEvent({ application: app, action: "discarded", result: "ok", actor, details: { productId: app.shopifyProductId, productExisted: Boolean(product) } }, tx);
  });
}

// ---------------------------------------------------------------------------
// Data restore and Re-upload original image (adopted only; §3.7, A2, A5)
// ---------------------------------------------------------------------------

export interface RestorePlan {
  restore: { field: string; current: unknown; backup: unknown }[];
  notRestored: { field: string; current: unknown; backup: unknown; why: string }[];
  notBackedUp: string[];
  studioImagesLeft: { id: string; alt: string | null }[];
  missingOriginalImages: { id: string; alt: string | null; backupFileId: string }[];
  extraVariants: { id: string; title: string }[];
  missingVariants: { id: string; title: string }[];
  input: ProductSetInput | null;
  metafields: { set: { key: string; value: string }[]; remove: string[] };
  template: BackupDocument["customizerTemplate"];
}

const RESTORABLE_PRODUCT = ["title", "descriptionHtml", "vendor", "productType", "tags"] as const;

export function buildRestorePlan(backup: BackupDocument, current: ShopifyProduct, mediaMap: Record<string, { mediaGid: string; sha256: string }>): RestorePlan {
  const b = backup.product;
  const restore: RestorePlan["restore"] = [];
  const notRestored: RestorePlan["notRestored"] = [];
  for (const k of RESTORABLE_PRODUCT) if (canonicalJson(current[k]) !== canonicalJson(b[k])) restore.push({ field: k, current: current[k], backup: b[k] });
  for (const k of ["handle", "status"] as const) if (current[k] !== b[k]) notRestored.push({ field: k, current: current[k], backup: b[k], why: "Reference only: Studio never changes it on adopted products." });

  const missingVariants = b.variants.filter((v) => !current.variants.some((c) => c.id === v.id)).map((v) => ({ id: v.id, title: v.title }));
  const extraVariants = current.variants.filter((c) => !b.variants.some((v) => v.id === c.id)).map((v) => ({ id: v.id, title: v.title }));
  // Options as the backup had them, plus values only variants added later use (those are kept).
  const expectedOptions = b.options.map((o) => ({
    ...o,
    values: [...o.values, ...current.variants.filter((c) => extraVariants.some((e) => e.id === c.id)).flatMap((c) => c.selectedOptions.filter((x) => x.name === o.name && !o.values.includes(x.value)).map((x) => x.value))].filter((v, i, a) => a.indexOf(v) === i),
  }));
  let variantsDiffer = canonicalJson(current.options) !== canonicalJson(expectedOptions);
  if (variantsDiffer) restore.push({ field: "options", current: current.options, backup: expectedOptions });
  for (const v of b.variants) {
    const c = current.variants.find((x) => x.id === v.id);
    if (!c) continue;
    for (const k of ["sku", "barcode", "price", "compareAtPrice", "inventoryPolicy", "taxable", "selectedOptions"] as const) {
      if (canonicalJson(c[k]) !== canonicalJson(v[k])) {
        restore.push({ field: `variant ${v.title} ${k}`, current: c[k], backup: v[k] });
        variantsDiffer = true;
      }
    }
    const ci = c.inventoryItem, bi = v.inventoryItem;
    if (bi && canonicalJson({ t: ci?.tracked, r: ci?.requiresShipping, c: ci?.unitCost?.amount, w: ci?.measurement?.weight }) !== canonicalJson({ t: bi.tracked, r: bi.requiresShipping, c: bi.unitCost?.amount, w: bi.measurement?.weight })) {
      restore.push({ field: `variant ${v.title} inventory item`, current: ci, backup: bi });
      variantsDiffer = true;
    }
  }

  let input: ProductSetInput | null = null;
  const productFields: ProductSetInput = {};
  for (const k of RESTORABLE_PRODUCT) if (restore.some((r) => r.field === k)) (productFields as Record<string, unknown>)[k] = b[k];
  if (variantsDiffer && !missingVariants.length) {
    // The complete variant list by id; variants added after adoption are kept unchanged.
    productFields.productOptions = b.options.map((o) => ({ name: o.name, values: o.values.map((name) => ({ name })) }));
    for (const e of extraVariants) {
      const c = current.variants.find((x) => x.id === e.id)!;
      for (const o of c.selectedOptions) {
        const opt = productFields.productOptions.find((x) => x.name === o.name);
        if (opt && !opt.values.some((x) => x.name === o.value)) opt.values.push({ name: o.value });
      }
    }
    productFields.variants = [
      ...b.variants.map((v) => ({
        id: v.id,
        optionValues: v.selectedOptions.map((o) => ({ optionName: o.name, name: o.value })),
        sku: v.sku ?? "",
        barcode: v.barcode,
        price: v.price,
        compareAtPrice: v.compareAtPrice,
        inventoryPolicy: v.inventoryPolicy as "CONTINUE" | "DENY",
        taxable: v.taxable,
        ...(v.inventoryItem
          ? {
              inventoryItem: {
                tracked: v.inventoryItem.tracked,
                requiresShipping: v.inventoryItem.requiresShipping,
                ...(v.inventoryItem.unitCost ? { cost: v.inventoryItem.unitCost.amount } : {}),
                ...(v.inventoryItem.measurement?.weight ? { measurement: { weight: { value: v.inventoryItem.measurement.weight.value, unit: v.inventoryItem.measurement.weight.unit as "GRAMS" } } } : {}),
              },
            }
          : {}),
      })),
      ...extraVariants.map((e) => {
        const c = current.variants.find((x) => x.id === e.id)!;
        return { id: c.id, optionValues: c.selectedOptions.map((o) => ({ optionName: o.name, name: o.value })), sku: c.sku ?? "" };
      }),
    ];
  } else if (variantsDiffer) {
    notRestored.push({ field: "variants", current: null, backup: null, why: `Backed-up variant(s) no longer exist: ${missingVariants.map((v) => v.title).join(", ")}. Studio never recreates variants.` });
  }
  if (Object.keys(productFields).length) input = productFields;

  const set: { key: string; value: string }[] = [];
  const remove: string[] = [];
  for (const k of ["customizer", "fulfillment"] as const) {
    const before = backup.appMetafields[k];
    if (before === current.appMetafields[k]) continue;
    restore.push({ field: `$app:${k}`, current: current.appMetafields[k] ? "(set)" : null, backup: before ? "(set)" : null });
    if (before) set.push({ key: k, value: before });
    else remove.push(k);
  }

  const originalIds = new Set(backup.media.map((m) => m.id));
  const studioImagesLeft = current.media.filter((m) => !originalIds.has(m.id) && isStudioOwned(m, mediaMap)).map((m) => ({ id: m.id, alt: m.alt }));
  const missingOriginalImages = backup.media.filter((m) => !current.media.some((c) => c.id === m.id)).map((m) => ({ id: m.id, alt: m.alt, backupFileId: m.backupFileId }));
  if (canonicalJson(current.media.filter((m) => originalIds.has(m.id)).map((m) => m.id)) !== canonicalJson(backup.media.filter((m) => current.media.some((c) => c.id === m.id)).map((m) => m.id))) {
    notRestored.push({ field: "image order", current: null, backup: null, why: "Images are never reordered on adopted products." });
  }
  for (const m of backup.media) {
    const c = current.media.find((x) => x.id === m.id);
    if (c && c.alt !== m.alt) notRestored.push({ field: `image ${m.id} alt`, current: c.alt, backup: m.alt, why: "Media are reference only." });
  }
  return { restore, notRestored, notBackedUp: backup.notBackedUp, studioImagesLeft, missingOriginalImages, extraVariants, missingVariants, input, metafields: { set, remove }, template: backup.customizerTemplate };
}

async function loadBackup(shop: string, app: ProductApplication) {
  if (app.mode !== "adopted" || !app.adoptionBackupFileId) throw new ApplicationError("Only adopted applications have a backup.", "NO_BACKUP");
  const expected = await recordedBackupSha(app.id);
  if (!expected) throw new ApplicationError("The backup's recorded checksum is missing.", "BACKUP_INVALID");
  return verifyBackup(shop, app.adoptionBackupFileId, expected);
}

/** Read-only plan for the restore screen (verifies the backup first). */
export async function restorePreview(shop: string, id: string, gql: StudioGql) {
  const app = await load(shop, id);
  const backup = await loadBackup(shop, app);
  const product = await readProduct(gql, app.shopifyProductId!);
  if (!product) throw new ApplicationError("The product no longer exists.", "PRODUCT_GONE");
  return { app, backup, product, plan: buildRestorePlan(backup, product, app.mediaMap as Record<string, { mediaGid: string; sha256: string }>) };
}

/**
 * "Restore product data": restorable fields from the verified backup (one
 * productSet with no files, metafieldsSet/Delete), then a post-restore
 * comparison; only when it matches: remove the marker, restore the template
 * row, detach. Images are never removed.
 */
export async function restoreProductData(shop: string, actor: Actor, id: string, gql: StudioGql, typed: string) {
  requireWrites(shop);
  const app = await load(shop, id);
  if (!["applied", "failed", "conflict", "prepared"].includes(app.status)) throw new ApplicationError(`Data restore isn't available while the application is ${app.status}.`, "STATE");
  if (typed.trim() !== "RESTORE") throw new ApplicationError("Type RESTORE to confirm.", "CONFIRMATION");
  const { backup, product, plan } = await restorePreview(shop, id, gql);
  if (product.status !== "DRAFT") throw new ApplicationError(`The product is ${product.status}; Studio only writes to DRAFT products.`, "NOT_DRAFT");
  // Drift check: unless a conflict is being resolved by this restore, the product must be as Studio left it.
  if (app.status !== "conflict" && app.lastShopifyFingerprint && productFingerprint(product) !== app.lastShopifyFingerprint) {
    throw new ApplicationError("The product changed outside Studio since the last apply. Review the conflict first.", "DRIFT");
  }
  const t0 = Date.now();
  await recordEvent({ application: app, action: "data_restore", result: "info", actor, details: { phase: "started", restore: plan.restore.map((r) => r.field), notRestored: plan.notRestored.map((r) => r.field) } });
  if (plan.input) await productSetWithoutFiles(shop, gql, plan.input, product.id);
  if (plan.metafields.set.length) await metafieldsSet(shop, gql, product.id, plan.metafields.set);
  if (plan.metafields.remove.length) await metafieldsDelete(shop, gql, product.id, plan.metafields.remove);

  const after = await readProduct(gql, product.id);
  const remaining = after ? buildRestorePlan(backup, after, app.mediaMap as Record<string, { mediaGid: string; sha256: string }>).restore.map((r) => r.field) : ["product disappeared"];
  if (remaining.length) {
    await recordEvent({ application: app, action: "data_restore_incomplete", result: "failed", actor, error: { code: "DATA_RESTORE_INCOMPLETE", message: `Still different: ${remaining.join(", ")}` }, durationMs: Date.now() - t0 });
    throw new ApplicationError(`Data restore incomplete. Still different: ${remaining.join(", ")}. The Studio marker was kept.`, "DATA_RESTORE_INCOMPLETE", remaining);
  }
  await metafieldsDelete(shop, gql, product.id, ["studio"]);
  await db.$transaction(async (tx) => {
    if (app.templateId) {
      const t = plan.template;
      if (t) {
        await tx.customizerTemplate.update({
          where: { id: app.templateId },
          data: { config: typeof t.config === "string" ? t.config : JSON.stringify(t.config), enabled: Boolean(t.enabled), artworkVersionId: (t.artworkVersionId as string | null) ?? null, studioVariantMap: t.studioVariantMap ? (t.studioVariantMap as Prisma.InputJsonValue) : Prisma.DbNull },
        });
      } else {
        const designs = await tx.design.count({ where: { templateId: app.templateId } });
        if (designs) await tx.customizerTemplate.update({ where: { id: app.templateId }, data: { artworkVersionId: null, studioVariantMap: Prisma.DbNull } });
        else await tx.customizerTemplate.delete({ where: { id: app.templateId } });
      }
    }
    await tx.productApplication.update({ where: { id: app.id }, data: { status: "detached", activeKey: null, activeProductId: null, ...(plan.template ? {} : { templateId: null }) } });
    await recordEvent({ application: app, action: "data_restore", result: "ok", actor, durationMs: Date.now() - t0, details: { restored: plan.restore.map((r) => r.field), studioImagesLeft: plan.studioImagesLeft.map((m) => m.id), missingOriginalImages: plan.missingOriginalImages.map((m) => m.id) } }, tx);
  });
  return { plan, studioImagesLeft: plan.studioImagesLeft };
}

/** "Re-upload original image": appends a deleted original image again from the verified backup bytes. */
export async function reuploadOriginalImage(shop: string, actor: Actor, id: string, originalMediaId: string, gql: StudioGql) {
  requireWrites(shop);
  const app = await load(shop, id);
  if (isTerminal(app.status) && app.status !== "detached") throw new ApplicationError(`The application is ${app.status}.`, "TERMINAL");
  const backup = await loadBackup(shop, app);
  const entry = backup.media.find((m) => m.id === originalMediaId);
  if (!entry) throw new ApplicationError("That image is not in the backup.", "NOT_FOUND");
  const product = await readProduct(gql, app.shopifyProductId!);
  if (!product) throw new ApplicationError("The product no longer exists.", "PRODUCT_GONE");
  if (product.media.some((m) => m.id === originalMediaId)) throw new ApplicationError("That image is still on the product.", "STATE");
  const reuploaded = await db.applicationEvent.findFirst({ where: { applicationId: app.id, action: "reupload_original", result: "ok" } });
  const already = reuploaded && ((reuploaded.details as { originalMediaId?: string }).originalMediaId === originalMediaId);
  if (already && product.media.some((m) => m.alt === entry.alt)) throw new ApplicationError("That image was already re-uploaded.", "STATE");
  const { file, bytes } = await verifyBackupImage(shop, entry.backupFileId, entry.sha256);
  await appendMedia(shop, gql, product.id, [{ filename: `original-${originalMediaId.split("/").pop()}.${file.mimeType === "image/jpeg" ? "jpg" : "png"}`, mimeType: file.mimeType, bytes, alt: entry.alt ?? "" }]);
  await recordEvent({ application: app, action: "reupload_original", result: "ok", actor, details: { originalMediaId, backupFileId: entry.backupFileId, sha256: entry.sha256 } });
}

// ---------------------------------------------------------------------------
// Studio-managed templates (§5.2)
// ---------------------------------------------------------------------------

/** Why the Customizer editor must not change this template, or null when it may. */
export async function studioManagedReason(shop: string, template: { id: string; productId: string; artworkVersionId?: string | null }) {
  const app = await db.productApplication.findFirst({
    where: { shop, status: { notIn: ["detached", "deleted", "discarded"] }, OR: [{ templateId: template.id }, { activeProductId: template.productId }] },
    select: { id: true },
  });
  if (app) return { reason: "This product is managed by Typetees Studio. Change it in Studio, or detach it there first.", applicationId: app.id };
  const linked = template.artworkVersionId !== undefined ? template.artworkVersionId : (await db.customizerTemplate.findUnique({ where: { id: template.id }, select: { artworkVersionId: true } }))?.artworkVersionId;
  if (linked) return { reason: "This product's customizer is linked to a Studio artwork version. Change it in Studio.", applicationId: null };
  return null;
}
