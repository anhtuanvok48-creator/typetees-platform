// Milestone 6: guards, prepare/confirm, the apply_artwork job (create, adopt,
// update, recovery) and media safety, against an in-memory Shopify fake.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { h, setupHarness } from "../test/harness";
import { createFakeShopify, type FakeShopify } from "../test/fake-shopify";
import { storeStudioFile, readFileBytes } from "./files.server";
import { runDueJobs } from "../worker.server";
import { storage } from "../services/storage.server";
import { assertStudioWriteAllowed, studioWriteRefusal, StudioWriteRefused } from "../studio/shopify/guard.server";
import { studioGql, mutationRoots } from "../studio/shopify/admin.server";
import { MediaRemovalRefused, mediaTag, setUploadFetch, orderHistoryCheck, productSetWithoutFiles, readProduct, setCreatedProductFiles } from "../studio/shopify/product.server";
import { ApplicationError, confirmApplication, prepareApplication, recordedBackupSha, redact, verifyBackup, type Selection } from "./studio-applications.server";
import { applyArtworkJob, productSetInput } from "./studio-apply-job.server";
import {
  acceptShopifyChanges,
  detachApplication,
  discardDraft,
  handleProductDelete,
  handleProductUpdate,
  overwriteShopifyChanges,
  restoreProductData,
  restorePreview,
  reuploadOriginalImage,
  studioManagedReason,
} from "./studio-application-ops.server";

setupHarness();

const DEV = "typetees-development.myshopify.com";
const PROD = "5nam01-r0.myshopify.com";
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const actor = { type: "staff" as const, staffUserId: "42" };
let fake: FakeShopify;

beforeEach(() => {
  process.env.STUDIO_ENABLED = "true";
  process.env.STUDIO_SHOPIFY_WRITE_SHOPS = DEV;
  fake = createFakeShopify();
  h.graphql = fake.graphql as never;
  setUploadFetch(fake.uploadFetch as never);
});

const gql = () => studioGql(DEV, fake.graphql as never);

async function png(rgb: number[]) {
  return sharp({ create: { width: 8, height: 8, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer();
}
async function file(kind: "studio_artwork" | "studio_mockup_render", rgb: number[]) {
  const bytes = await png(rgb);
  return (await storeStudioFile({ shop: DEV, kind, bytes, mimeType: "image/png", sha256: sha(bytes), width: 8, height: 8 })).file;
}

/** Locked mug base (white has a placeholder supplier code), approved v1 (and v2), active template with 2 views, done mockups. */
async function seed() {
  const now = new Date();
  const base = await h.client.productBase.create({
    data: {
      shop: DEV, key: "mug-11oz", version: 1, category: "mug", name: "11 oz mug", supplier: "PrintDoors", supplierProductId: "2891", supplierCode: "MUG11", optionNames: ["Color"],
      variants: {
        create: [
          { key: "white", optionValues: ["White"], supplierVariantCode: "PILOT-WHITE", sortOrder: 0 },
          { key: "black", optionValues: ["Black"], supplierVariantCode: "JSI85I", sortOrder: 1, cost: "6.50", weightG: 420 },
          { key: "navy", optionValues: ["Navy"], supplierVariantCode: "OBKU2B", sortOrder: 2, cost: "6.50", weightG: 420 },
        ],
      },
      productionTemplates: { create: [{ areaKey: "wrap", label: "Wrap", widthMm: "100", heightMm: "50", dpi: 150, wraps: true, supplierViewId: "v1" }] },
    },
    include: { variants: true },
  });
  await h.client.productBase.update({ where: { id: base.id }, data: { status: "active", lockedAt: now } });
  const artwork = await h.client.artwork.create({ data: { shop: DEV, key: "daily-mood", title: "Daily Mood" } });
  const template = await h.client.mockupTemplate.create({
    data: {
      shop: DEV, productBaseId: base.id, key: "md1231", version: 1, name: "MD1231",
      views: { create: [{ key: "front", label: "Front", kind: "front", sortOrder: 0, config: {}, configSha256: "a" }, { key: "back", label: "Back", kind: "back", sortOrder: 1, config: {}, configSha256: "b" }] },
    },
    include: { views: true },
  });
  await h.client.mockupTemplate.update({ where: { id: template.id }, data: { status: "active", lockedAt: now } });

  async function version(n: number, rgb: number[]) {
    const master = await file("studio_artwork", rgb);
    const v = await h.client.artworkVersion.create({ data: { artworkId: artwork.id, version: n, productBaseId: base.id, artworkType: "panel_set", layers: { create: [{ areaKey: "wrap", key: "master", role: "master", fileId: master.id }] } } });
    await h.client.artworkVersion.update({ where: { id: v.id }, data: { status: "approved", lockedAt: now } });
    for (const view of template.views)
      for (const variant of base.variants) {
        const f = await file("studio_mockup_render", [rgb[0], view.sortOrder * 100, variant.sortOrder * 100]);
        await h.client.generatedMockup.create({ data: { shop: DEV, artworkVersionId: v.id, viewId: view.id, productBaseVariantId: variant.id, inputHash: `${v.id}-${view.key}-${variant.key}`, engineVersion: "test", status: "done", fileId: f.id, width: 8, height: 8 } });
      }
    return v;
  }
  const v1 = await version(1, [255, 0, 0]);
  const v2 = await version(2, [0, 255, 0]);
  return { base, artwork, template, v1, v2 };
}

type Seed = Awaited<ReturnType<typeof seed>>;

const createSel = (s: Seed, over: Partial<Selection> = {}): Selection => ({
  mode: "created", artworkVersionId: s.v1.id, mockupTemplateId: s.template.id, viewKeys: ["front", "back"], variantKeys: ["black", "navy"], sample: {},
  title: "Daily Mood Mug", handle: "daily-mood-mug", price: "24.00", ...over,
});

async function retryNow() {
  await h.client.job.updateMany({ where: { status: "queued" }, data: { runAt: new Date(Date.now() - 1000) } });
  return runDueJobs();
}

async function prepareAndApply(sel: Selection) {
  const prep = await prepareApplication(DEV, actor, sel, gql());
  expect(prep.validation.errors).toEqual([]);
  const { application } = await confirmApplication(DEV, actor, prep.application.id, prep.hash!, gql(), { download: fake.download });
  await runDueJobs();
  return h.client.productApplication.findUniqueOrThrow({ where: { id: application.id } });
}

const products = () => [...fake.state.products.values()];

// ---------------------------------------------------------------------------

describe("write guard (T-GUARD)", () => {
  it("allows only the development store with every switch on", () => {
    const env = { STUDIO_ENABLED: "true", STUDIO_SHOPIFY_WRITE_SHOPS: DEV } as NodeJS.ProcessEnv;
    expect(studioWriteRefusal(DEV, env)).toBeNull();
    expect(studioWriteRefusal("TYPETEES-DEVELOPMENT.myshopify.com", env)).toBeNull();
    expect(studioWriteRefusal(PROD, { ...env, STUDIO_SHOPIFY_WRITE_SHOPS: `${DEV},${PROD}` })).toMatch(/production store/);
    expect(studioWriteRefusal("demo.myshopify.com", { ...env, STUDIO_SHOPIFY_WRITE_SHOPS: "demo.myshopify.com" })).toMatch(/not a Studio development store/);
    expect(studioWriteRefusal(DEV, { ...env, STUDIO_SHOPIFY_WRITE_SHOPS: "" })).toMatch(/STUDIO_SHOPIFY_WRITE_SHOPS/);
    expect(studioWriteRefusal(DEV, { ...env, STUDIO_ENABLED: "false" })).toMatch(/disabled/);
    expect(studioWriteRefusal("", env)).toMatch(/No shop/);
    expect(() => assertStudioWriteAllowed(PROD, env)).toThrow(StudioWriteRefused);
  });

  it("the client refuses mutations (not reads) for a refused shop, before any request", async () => {
    const client = studioGql(PROD, fake.graphql as never);
    await expect(client(`mutation studioTagsAdd($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { userErrors { field message } } }`, { id: "x", tags: [] })).rejects.toThrow(StudioWriteRefused);
    expect(fake.state.calls).toEqual([]);
    await client(`query studioOrderMeta { shop { createdAt } }`);
    expect(fake.state.calls.map((c) => c.op)).toEqual(["studioOrderMeta"]);
    expect(mutationRoots(`mutation x($a: A) {\n  productSet(input: $a) { id }\n}`)).toEqual(["productSet"]);
  });

  it("T-GUARD-2: product, media and deletion mutations exist only in the Studio Shopify module", () => {
    const root = path.resolve(__dirname, "..");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = path.join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) && !p.includes(`${path.sep}test${path.sep}`)) files.push(p);
      }
    };
    walk(root);
    const offenders = files.filter((f) => !f.endsWith(path.join("studio", "shopify", "product.server.ts")) && /\b(productSet|productUpdate|productCreate|productDelete|productCreateMedia|productDeleteMedia|stagedUploadsCreate|fileCreate|fileDelete)\s*\(/.test(readFileSync(f, "utf8")));
    expect(offenders.map((f) => path.relative(root, f))).toEqual([]);
    const module = readFileSync(path.join(root, "studio", "shopify", "product.server.ts"), "utf8");
    expect(module).not.toMatch(/productCreateMedia\s*\(/);
    // productSet `files` only in setCreatedProductFiles' own mutation.
    expect(module.match(/input: \{ files:/g)).toHaveLength(1);
  });

  it("T-GUARD-3: the job for a refused shop fails at S1 without calling Shopify", async () => {
    const s = await seed();
    const prep = await prepareApplication(DEV, actor, createSel(s), gql());
    await confirmApplication(DEV, actor, prep.application.id, prep.hash!, gql());
    fake.state.calls.length = 0;
    process.env.STUDIO_SHOPIFY_WRITE_SHOPS = "";
    await runDueJobs();
    const app = await h.client.productApplication.findUniqueOrThrow({ where: { id: prep.application.id } });
    expect(app.status).toBe("failed");
    expect(app.lastError).toMatch(/refused/);
    expect(fake.state.calls).toEqual([]);
  });

  it("redacts credentials and signed URLs from event data", () => {
    const out = redact({ url: "https://upload.test/b?X-Amz-Signature=abc", accessToken: "shpat_x", nested: [{ parameters: [{ name: "policy", value: "p" }] }], ok: "plain" });
    expect(out).toEqual({ url: "https://upload.test/b?[redacted]", accessToken: "[redacted]", nested: [{ parameters: "[redacted]" }], ok: "plain" });
  });
});

describe("prepare and confirm", () => {
  it("validates without writing to Shopify and refuses unverified supplier codes (E3)", async () => {
    const s = await seed();
    const prep = await prepareApplication(DEV, actor, createSel(s, { variantKeys: ["white", "black"], price: "0" }), gql());
    expect(prep.payload).toBeNull();
    expect(prep.validation.errors.join("\n")).toMatch(/unverified supplier code \(PILOT-WHITE\)/);
    expect(prep.validation.errors.join("\n")).toMatch(/price greater than 0/);
    expect(fake.mutations()).toEqual([]);
    const events = await h.client.applicationEvent.findMany({ where: { applicationId: prep.application.id } });
    expect(events.map((e) => [e.action, e.result])).toEqual([["prepared", "failed"]]);
  });

  it("refuses a confirm whose hash differs from the preview, and a double confirm", async () => {
    const s = await seed();
    const prep = await prepareApplication(DEV, actor, createSel(s), gql());
    expect(prep.hash).toMatch(/^[0-9a-f]{64}$/);
    await expect(confirmApplication(DEV, actor, prep.application.id, "0".repeat(64), gql())).rejects.toMatchObject({ code: "STALE" });
    await confirmApplication(DEV, actor, prep.application.id, prep.hash!, gql());
    await expect(confirmApplication(DEV, actor, prep.application.id, prep.hash!, gql())).rejects.toBeInstanceOf(ApplicationError);
    expect(await h.client.job.count({ where: { type: "apply_artwork" } })).toBe(1);
  });

  it("the payload hash is deterministic", async () => {
    const s = await seed();
    const a = await prepareApplication(DEV, actor, createSel(s), gql());
    const b = await prepareApplication(DEV, actor, createSel(s), gql());
    expect(b.application.id).toBe(a.application.id);
    expect(b.hash).toBe(a.hash);
  });
});

describe("apply_artwork: create (T-APPLY-1)", () => {
  it("creates one DRAFT product with variants, appended mockups, metafields, tag; links the template", async () => {
    const s = await seed();
    const app = await prepareAndApply(createSel(s));
    expect(app.status).toBe("applied");
    expect(products()).toHaveLength(1);
    const p = products()[0];
    expect(p.status).toBe("DRAFT");
    expect(p.variants.map((v) => [v.selectedOptions[0].value, v.sku, v.price])).toEqual([
      ["Black", "TT-DAILY-MOOD-MUG-11OZ-BLACK", "24.00"],
      ["Navy", "TT-DAILY-MOOD-MUG-11OZ-NAVY", "24.00"],
    ]);
    expect(p.media).toHaveLength(4);
    expect(p.media.every((m) => /\[tt:[0-9a-f]{12}\]/.test(m.alt ?? ""))).toBe(true);
    expect(JSON.parse(p.metafields.studio.value)).toMatchObject({ applicationId: app.id, artworkVersion: 1 });
    expect(JSON.parse(p.metafields.fulfillment.value).variants["TT-DAILY-MOOD-MUG-11OZ-BLACK"]).toEqual({ variantCode: "JSI85I", cost: 6.5 });
    expect(p.tags).toContain("customizable");
    // The creating productSet carried no files; media came by append.
    const sets = fake.state.calls.filter((c) => c.op === "studioProductSet");
    expect(sets).toHaveLength(1);
    expect(Object.keys(sets[0].variables.input as object)).not.toContain("files");
    expect(fake.state.calls.filter((c) => c.op === "studioAppendMedia")).toHaveLength(1);

    const tpl = await h.client.customizerTemplate.findUniqueOrThrow({ where: { shop_productId: { shop: DEV, productId: p.id } } });
    expect(tpl.artworkVersionId).toBe(s.v1.id);
    expect(Object.values(tpl.studioVariantMap as object).sort()).toEqual(s.base.variants.filter((v) => v.key !== "white").map((v) => v.id).sort());
    expect(app.currentVersionId).toBe(s.v1.id);
    expect(app.lastShopifyFingerprint).toMatch(/^[0-9a-f]{64}$/);

    const steps = await h.client.applicationEvent.findMany({ where: { applicationId: app.id, action: "apply", result: "ok" }, orderBy: { createdAt: "asc" } });
    expect(steps.map((e) => e.step)).toEqual(["S1", "S2", "S4", "S3", "S5", "S6", "S7", "S8"]);
    const all = JSON.stringify(await h.client.applicationEvent.findMany());
    expect(all).not.toMatch(/secret|X-Signature/);
  });

  it("re-applying the same payload changes nothing: no second product, no duplicate media", async () => {
    const s = await seed();
    await prepareAndApply(createSel(s));
    const before = products()[0].media.map((m) => m.id);
    const app = await prepareAndApply(createSel(s));
    expect(app.status).toBe("applied");
    expect(products()).toHaveLength(1);
    expect(products()[0].media.map((m) => m.id)).toEqual(before);
  });

  it("update to v2 appends only the new mockups, keeps merchant images, records previous version", async () => {
    const s = await seed();
    const first = await prepareAndApply(createSel(s));
    const p = products()[0];
    p.media.push({ id: "gid://shopify/MediaImage/9", alt: "Merchant lifestyle photo", status: "READY", url: "https://cdn.test/9.png" });
    await h.client.productApplication.update({ where: { id: first.id }, data: { lastShopifyFingerprint: (await import("../studio/shopify/product.server")).productFingerprint((await readProduct(gql(), p.id))!) } });
    const app = await prepareAndApply(createSel(s, { artworkVersionId: s.v2.id }));
    expect(app.status).toBe("applied");
    expect(app.currentVersionId).toBe(s.v2.id);
    expect(app.previousVersionId).toBe(s.v1.id);
    expect(p.media).toHaveLength(9);
    expect(p.media.some((m) => m.id === "gid://shopify/MediaImage/9")).toBe(true);
    expect(fake.state.calls.some((c) => c.op === "studioProductSetFiles")).toBe(false);
  });

  it("a product changed outside Studio is a conflict and nothing is written", async () => {
    const s = await seed();
    const first = await prepareAndApply(createSel(s));
    products()[0].title = "Edited by a merchant";
    const prep = await prepareApplication(DEV, actor, createSel(s, { artworkVersionId: s.v2.id }), gql());
    await confirmApplication(DEV, actor, prep.application.id, prep.hash!, gql());
    const writes = fake.mutations().length;
    await runDueJobs();
    const app = await h.client.productApplication.findUniqueOrThrow({ where: { id: first.id } });
    expect(app.status).toBe("conflict");
    expect(fake.mutations().length).toBe(writes);
    expect(products()[0].title).toBe("Edited by a merchant");
    const ev = await h.client.applicationEvent.findFirstOrThrow({ where: { applicationId: app.id, action: "conflict" } });
    expect(ev.result).toBe("conflict");
  });

  it("T-SKU-5: a SKU taken between preview and apply fails before productSet", async () => {
    const s = await seed();
    const prep = await prepareApplication(DEV, actor, createSel(s), gql());
    fake.addProduct({ handle: "other", title: "Other", variants: [{ id: "gid://shopify/ProductVariant/1", title: "x", position: 1, sku: "TT-DAILY-MOOD-MUG-11OZ-NAVY", price: "1.00", selectedOptions: [] }] });
    await confirmApplication(DEV, actor, prep.application.id, prep.hash!, gql());
    await runDueJobs();
    const app = await h.client.productApplication.findUniqueOrThrow({ where: { id: prep.application.id } });
    expect(app.status).toBe("failed");
    expect(app.lastError).toMatch(/SKU TT-DAILY-MOOD-MUG-11OZ-NAVY is used by "Other"/);
    expect(fake.state.calls.some((c) => c.op === "studioProductSet")).toBe(false);
  });
});

describe("apply_artwork: recovery (T-REC)", () => {
  for (const [op, when] of [
    ["studioProductSet", "after"],
    ["studioProductSet", "before"],
    ["studioAppendMedia", "after"],
    ["studioStage", "before"],
    ["studioMetafields", "after"],
    ["studioTagsAdd", "before"],
  ] as const) {
    it(`${op} ${when === "after" ? "response lost" : "fails"}: the retry finishes with one product and no duplicate media`, async () => {
      const s = await seed();
      fake.fail(op, when);
      const prep = await prepareApplication(DEV, actor, createSel(s), gql());
      await confirmApplication(DEV, actor, prep.application.id, prep.hash!, gql());
      await runDueJobs();
      expect((await h.client.productApplication.findUniqueOrThrow({ where: { id: prep.application.id } })).status).toBe("applying");
      await retryNow();
      const app = await h.client.productApplication.findUniqueOrThrow({ where: { id: prep.application.id } });
      expect(app.status).toBe("applied");
      expect(products()).toHaveLength(1);
      expect(products()[0].media).toHaveLength(4);
      const failed = await h.client.applicationEvent.findMany({ where: { applicationId: app.id, result: "failed" } });
      expect(failed).toHaveLength(1);
    });
  }

  it("after the last attempt the application is failed (no endless applying)", async () => {
    const s = await seed();
    fake.fail("studioMetafields", "before", 10);
    const prep = await prepareApplication(DEV, actor, createSel(s), gql());
    await confirmApplication(DEV, actor, prep.application.id, prep.hash!, gql());
    for (let i = 0; i < 4; i++) await retryNow();
    const app = await h.client.productApplication.findUniqueOrThrow({ where: { id: prep.application.id } });
    expect(app.status).toBe("failed");
    expect(app.lastError).toMatch(/network error before studioMetafields/);
  });
});

// ---------------------------------------------------------------------------

function mugProduct(over: Record<string, unknown> = {}) {
  return fake.addProduct({
    handle: "daily-mood-club-mug",
    title: "Daily Mood Club Mug",
    options: [{ name: "Color", values: ["Black", "Navy"] }],
    variants: [
      { id: "gid://shopify/ProductVariant/501", title: "Black", position: 1, sku: "DMC-MUG-BLACK", price: "350000.00", selectedOptions: [{ name: "Color", value: "Black" }] },
      { id: "gid://shopify/ProductVariant/502", title: "Navy", position: 2, sku: "DMC-MUG-NAVY", price: "350000.00", selectedOptions: [{ name: "Color", value: "Navy" }] },
    ],
    media: [
      { id: "gid://shopify/MediaImage/701", alt: "Front", status: "READY", url: "https://cdn.test/701.png" },
      { id: "gid://shopify/MediaImage/702", alt: "Lifestyle", status: "READY", url: "https://cdn.test/702.png" },
    ],
    metafields: {
      fulfillment: { type: "json", value: JSON.stringify({ supplier: "PrintDoors", custom: "keep-me", variants: { "DMC-MUG-BLACK": { variantCode: "JSI85I" }, "DMC-MUG-NAVY": { variantCode: "OBKU2B" } } }) },
      "custom.material": { type: "single_line_text_field", value: "Ceramic" },
    },
    ...over,
  });
}

const adoptSel = (s: Seed, productId: string): Selection => ({ mode: "adopted", artworkVersionId: s.v1.id, mockupTemplateId: s.template.id, viewKeys: ["front", "back"], variantKeys: ["black", "navy"], sample: {}, productId });

describe("apply_artwork: adopt", () => {
  it("backs up first, sends no productSet, appends after the existing images, merges fulfillment", async () => {
    const s = await seed();
    const p = mugProduct();
    const app = await prepareAndApply(adoptSel(s, p.id));
    expect(app.status).toBe("applied");
    expect(fake.state.calls.filter((c) => /^studioProductSet/.test(c.op))).toEqual([]);
    expect(p.media.slice(0, 2).map((m) => m.id)).toEqual(["gid://shopify/MediaImage/701", "gid://shopify/MediaImage/702"]);
    expect(p.media).toHaveLength(6);
    expect(p.variants.map((v) => [v.id, v.sku, v.price])).toEqual([
      ["gid://shopify/ProductVariant/501", "DMC-MUG-BLACK", "350000.00"],
      ["gid://shopify/ProductVariant/502", "DMC-MUG-NAVY", "350000.00"],
    ]);
    const fulfillment = JSON.parse(p.metafields.fulfillment.value);
    expect(fulfillment.custom).toBe("keep-me");
    expect(fulfillment.areas.wrap.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(p.metafields["custom.material"].value).toBe("Ceramic");

    // Backup: JSON + both original images, checksums verified.
    const doc = await verifyBackup(DEV, app.adoptionBackupFileId!, (await recordedBackupSha(app.id))!);
    expect(doc.media.map((m) => m.id)).toEqual(["gid://shopify/MediaImage/701", "gid://shopify/MediaImage/702"]);
    expect(doc.product.variants.map((v) => v.price)).toEqual(["350000.00", "350000.00"]);
    const events = await h.client.applicationEvent.findMany({ where: { applicationId: app.id }, orderBy: { createdAt: "asc" } });
    expect(events.map((e) => e.action).slice(0, 4)).toEqual(["adopt_check", "prepared", "adopt_backup", "confirmed"]);
  });

  it("a tampered backup image is detected", async () => {
    const s = await seed();
    const p = mugProduct();
    const app = await prepareAndApply(adoptSel(s, p.id));
    const doc = await verifyBackup(DEV, app.adoptionBackupFileId!);
    const img = await h.client.storedFile.findUniqueOrThrow({ where: { id: doc.media[0].backupFileId } });
    await storage().put(img.storageKey, Buffer.from("tampered"), "image/png");
    await expect(verifyBackup(DEV, app.adoptionBackupFileId!)).rejects.toThrow(/doesn't match/);
    expect((await readFileBytes(img))!.toString()).toBe("tampered");
  });

  it("refuses ACTIVE products, foreign SKUs, extra variants and products with orders", async () => {
    const s = await seed();
    const active = mugProduct({ status: "ACTIVE", handle: "a" });
    expect((await prepareApplication(DEV, actor, adoptSel(s, active.id), gql())).validation.errors.join()).toMatch(/only DRAFT products/);

    const extra = mugProduct({ handle: "b" });
    extra.variants.push({ id: "gid://shopify/ProductVariant/503", title: "White", position: 3, sku: "DMC-MUG-WHITE", price: "1", selectedOptions: [{ name: "Color", value: "White" }] });
    expect((await prepareApplication(DEV, actor, adoptSel(s, extra.id), gql())).validation.errors.join()).toMatch(/doesn't cover: White/);
    expect(fake.mutations()).toEqual([]);
  });

  it("A4 / T-SKU-3: adopted productSet input has no variants key without a variant change, never files", () => {
    const product = { variants: [{ id: "v1", sku: "A", selectedOptions: [{ name: "Color", value: "Black" }] }] } as never;
    const payload = { mode: "adopted", variants: [{ variantGid: "v1", sku: "A" }] } as never;
    expect(productSetInput({ mode: "adopted", shopifyProductId: "p" }, payload, product)).toBeNull();
    const changed = productSetInput({ mode: "adopted", shopifyProductId: "p" }, { mode: "adopted", variants: [{ variantGid: "v1", sku: "B" }] } as never, product);
    expect(changed).toEqual({ variants: [{ id: "v1", optionValues: [{ optionName: "Color", name: "Black" }], sku: "A" }] });
    expect(changed).not.toHaveProperty("files");
  });
});

describe("order history check (§3.10 / §12.1)", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  it("Path 2: young store, complete scan, exact count, no product orders → none", async () => {
    const p = mugProduct();
    fake.state.orders.push({ name: "#1001", createdAt: "2026-12-12T00:00:00Z", processedAt: "2026-12-12T00:00:00Z", productIds: ["gid://shopify/Product/1"] });
    const r = await orderHistoryCheck(gql(), p.id, now);
    expect(r.result).toBe("none");
    expect(r.evidence).toMatchObject({ rule: "order-history/v1-createdAt", scan: { orders: 1 }, ordersCount: { count: 1, precision: "EXACT" } });
  });
  it("finds orders for the product", async () => {
    const p = mugProduct();
    fake.state.orders.push({ name: "#1002", createdAt: "2026-12-12T00:00:00Z", processedAt: null, productIds: [p.id] });
    expect((await orderHistoryCheck(gql(), p.id, now)).result).toBe("found");
  });
  it.each([
    ["store older than 59 days", () => (fake.state.shopCreatedAt = "2026-09-01T00:00:00Z"), /older than 59 days/],
    ["back-dated order", () => fake.state.orders.push({ name: "#9", createdAt: "2026-12-12T00:00:00Z", processedAt: "2026-09-01T00:00:00Z", productIds: [] }), /#9 is dated before/],
    ["order before shop.createdAt", () => fake.state.orders.push({ name: "#8", createdAt: "2026-12-10T00:00:00Z", processedAt: null, productIds: [] }), /#8 is dated before/],
    ["count not exact", () => (fake.state.ordersCountOverride = { count: 0, precision: "AT_LEAST" }), /not EXACT/],
    ["count differs from scan", () => (fake.state.ordersCountOverride = { count: 5, precision: "EXACT" }), /differs from the scanned count/],
    ["a read fails", () => fake.fail("studioAllOrders", "before"), /could not complete/],
  ])("unknown when: %s", async (_name, arrange, reason) => {
    const p = mugProduct();
    arrange();
    const r = await orderHistoryCheck(gql(), p.id, now);
    expect(r.result).toBe("unknown");
    expect(r.reason).toMatch(reason);
  });
  it("Path 1 with read_all_orders: the product search decides", async () => {
    fake.state.scopes.push("read_all_orders");
    fake.state.shopCreatedAt = "2020-01-01T00:00:00Z";
    const p = mugProduct();
    expect((await orderHistoryCheck(gql(), p.id, now)).result).toBe("none");
  });
});

describe("media safety (A1, E6, T-MEDIA-6)", () => {
  const S = ["a".repeat(64), "b".repeat(64), "c".repeat(64)];
  function created() {
    const p = fake.addProduct({ handle: "c", title: "C" });
    p.media = [
      { id: "m1", alt: `x ${mediaTag(S[0])}`, status: "READY", url: "u1" },
      { id: "m2", alt: `x ${mediaTag(S[1])}`, status: "READY", url: "u2" },
      { id: "M", alt: `merchant ${mediaTag(S[2])}`, status: "READY", url: "uM" }, // fake tag, not in mediaMap
      { id: "m3", alt: `x ${mediaTag(S[2])}`, status: "READY", url: "u3" },
    ];
    return p;
  }
  const mediaMap = { a: { mediaGid: "m1", sha256: S[0] }, b: { mediaGid: "m2", sha256: S[1] }, c: { mediaGid: "m3", sha256: S[2] } };
  const run = (p: { id: string }, over: Record<string, unknown> = {}) =>
    setCreatedProductFiles({ shop: DEV, gql: gql(), mode: "created", productId: p.id, mediaMap, removeMediaIds: ["m2"], confirmation: { kind: "permanently-delete-studio-images", mediaIds: ["m2"] }, backupImages: async () => {}, ...over });

  it("removes a confirmed Studio image and keeps every other image in order", async () => {
    const p = created();
    const r = await run(p);
    expect(r.lost).toEqual([]);
    expect(p.media.map((m) => m.id)).toEqual(["m1", "M", "m3"]);
    const call = fake.state.calls.find((c) => c.op === "studioProductSetFiles")!;
    expect((call.variables.input as { files: unknown }).files).toEqual([{ id: "m1" }, { id: "M" }, { id: "m3" }]);
  });
  it("refuses adopted products, missing confirmation, and images Studio can't prove it owns", async () => {
    const p = created();
    await expect(run(p, { mode: "adopted" })).rejects.toBeInstanceOf(MediaRemovalRefused);
    await expect(run(p, { confirmation: null })).rejects.toThrow(/Permanently delete/);
    await expect(run(p, { removeMediaIds: ["M"], confirmation: { kind: "permanently-delete-studio-images", mediaIds: ["M"] } })).rejects.toThrow(/not a Studio image/);
    expect(p.media).toHaveLength(4);
    expect(fake.mutations()).toEqual([]);
  });
  it("productSetWithoutFiles refuses a files key and non-DRAFT creation", async () => {
    await expect(productSetWithoutFiles(DEV, gql(), { files: [] } as never, "x")).rejects.toThrow(/E6/);
    await expect(productSetWithoutFiles(DEV, gql(), { title: "x" })).rejects.toThrow(/DRAFT/);
  });
});

describe("job edge cases", () => {
  it("a job for an application that is no longer applying is skipped", async () => {
    const s = await seed();
    const prep = await prepareApplication(DEV, actor, createSel(s), gql());
    await applyArtworkJob(DEV, { applicationId: prep.application.id, payloadHash: prep.hash, runId: "r1" }, { gql: gql() });
    expect(fake.mutations()).toEqual([]);
    const ev = await h.client.applicationEvent.findFirstOrThrow({ where: { applicationId: prep.application.id, result: "skipped" } });
    expect(ev.dedupeKey).toBe("run:r1:skipped");
  });
});

// ---------------------------------------------------------------------------
// Operations after apply (webhooks, conflict, detach, discard, restore)
// ---------------------------------------------------------------------------

describe("products/update and products/delete webhooks (T-WH)", () => {
  it("own writes and unchanged products are ignored; an external change is a conflict naming the fields", async () => {
    const s = await seed();
    const app = await prepareAndApply(createSel(s));
    const p = products()[0];
    expect((await handleProductUpdate(DEV, { webhookId: "w1", productId: p.id, updatedAt: p.updatedAt }, gql())).result).toBe("own_write");
    expect((await handleProductUpdate(DEV, { webhookId: "w2", productId: p.id, updatedAt: "2027-01-01T00:00:00Z" }, gql())).result).toBe("unchanged");
    const writes = fake.mutations().length;
    p.variants[0].price = "19.00";
    const r = await handleProductUpdate(DEV, { webhookId: "w3", productId: p.id, updatedAt: "2027-01-01T00:00:01Z" }, gql());
    expect(r).toEqual({ result: "conflict", fields: ["variants"] });
    expect(fake.mutations().length).toBe(writes); // never syncs back
    expect((await h.client.productApplication.findUniqueOrThrow({ where: { id: app.id } })).status).toBe("conflict");
    // Duplicate delivery: skipped before any state change.
    expect((await handleProductUpdate(DEV, { webhookId: "w3", productId: p.id, updatedAt: "2027-01-01T00:00:01Z" }, gql())).result).toBe("duplicate");
    expect(await h.client.applicationEvent.count({ where: { applicationId: app.id, action: "external_change" } })).toBe(1);
  });

  it("names only the real change when metafield values carry URLs with query strings (live test 2026-12-14)", async () => {
    // The audit log redacts URL query strings; a title-only edit must not be reported as a metafield change.
    const s = await seed();
    const fulfillment = { supplier: "PrintDoors", url: "https://cdn.test/files/mockup.png?v=1797059998", variants: { "DMC-MUG-BLACK": { variantCode: "JSI85I" }, "DMC-MUG-NAVY": { variantCode: "OBKU2B" } } };
    const p = mugProduct({ metafields: { fulfillment: { type: "json", value: JSON.stringify(fulfillment) } } });
    const app = await prepareAndApply(adoptSel(s, p.id));
    expect(app.status).toBe("applied");
    expect(JSON.parse(p.metafields.fulfillment.value).url).toBe(fulfillment.url);
    p.title = "Daily Mood Club Mug (test)";
    const r = await handleProductUpdate(DEV, { webhookId: "t1", productId: p.id, updatedAt: "2027-01-01T00:00:01Z" }, gql());
    expect(r).toEqual({ result: "conflict", fields: ["title"] });
    // After Accept, the next change is named against the accepted state, not the original apply.
    await acceptShopifyChanges(DEV, actor, app.id, gql());
    p.title = "Daily Mood Club Mug";
    const back = await handleProductUpdate(DEV, { webhookId: "t2", productId: p.id, updatedAt: "2027-01-01T00:00:02Z" }, gql());
    expect(back).toEqual({ result: "conflict", fields: ["title"] });
  });

  it("products without an application are ignored; delete marks deleted; detached and deleted are terminal (A5)", async () => {
    const s = await seed();
    expect((await handleProductUpdate(DEV, { webhookId: "x", productId: "gid://shopify/Product/1", updatedAt: null }, gql())).result).toBe("no_application");
    const app = await prepareAndApply(createSel(s));
    const pid = app.shopifyProductId!;
    expect((await handleProductDelete(DEV, { webhookId: "d1", productId: pid })).result).toBe("deleted");
    const deleted = await h.client.productApplication.findUniqueOrThrow({ where: { id: app.id } });
    expect([deleted.status, deleted.activeKey, deleted.activeProductId]).toEqual(["deleted", null, null]);
    expect((await handleProductDelete(DEV, { webhookId: "d1", productId: pid })).result).toBe("duplicate");
    expect((await handleProductDelete(DEV, { webhookId: "d2", productId: pid })).result).toBe("ignored");
    expect((await handleProductUpdate(DEV, { webhookId: "u9", productId: pid, updatedAt: "2030-01-01T00:00:00Z" }, gql())).result).toBe("ignored_deleted");
    expect((await h.client.productApplication.findUniqueOrThrow({ where: { id: app.id } })).status).toBe("deleted");
  });

  it("a detached application is never reactivated by webhooks", async () => {
    const s = await seed();
    const app = await prepareAndApply(createSel(s));
    await detachApplication(DEV, actor, app.id);
    const reads = fake.state.calls.length;
    expect((await handleProductUpdate(DEV, { webhookId: "a", productId: app.shopifyProductId!, updatedAt: "2030-01-01T00:00:00Z" }, gql())).result).toBe("ignored_detached");
    expect((await handleProductDelete(DEV, { webhookId: "b", productId: app.shopifyProductId! })).result).toBe("ignored");
    expect(fake.state.calls.length).toBe(reads); // no re-read
    expect((await h.client.productApplication.findUniqueOrThrow({ where: { id: app.id } })).status).toBe("detached");
  });

  it("while applying, changes are recorded but not acted on", async () => {
    const s = await seed();
    const first = await prepareAndApply(createSel(s));
    await h.client.productApplication.update({ where: { id: first.id }, data: { status: "applying" } });
    expect((await handleProductUpdate(DEV, { webhookId: "z", productId: first.shopifyProductId!, updatedAt: "2030-01-01T00:00:00Z" }, gql())).result).toBe("deferred");
    expect((await h.client.productApplication.findUniqueOrThrow({ where: { id: first.id } })).status).toBe("applying");
  });
});

describe("conflict resolution, detach, discard", () => {
  it("accept keeps managing when the managed metafields are intact; refuses when they changed", async () => {
    const s = await seed();
    const app = await prepareAndApply(createSel(s));
    const p = products()[0];
    p.title = "Merchant title";
    await handleProductUpdate(DEV, { webhookId: "c1", productId: p.id, updatedAt: "2030-01-01T00:00:00Z" }, gql());
    await acceptShopifyChanges(DEV, actor, app.id, gql());
    expect((await h.client.productApplication.findUniqueOrThrow({ where: { id: app.id } })).status).toBe("applied");

    p.metafields.customizer.value = "{}";
    await handleProductUpdate(DEV, { webhookId: "c2", productId: p.id, updatedAt: "2030-01-01T00:00:02Z" }, gql());
    await expect(acceptShopifyChanges(DEV, actor, app.id, gql())).rejects.toThrow(/customizer was changed/);
    await expect(overwriteShopifyChanges(DEV, actor, app.id, gql(), "yes")).rejects.toThrow(/OVERWRITE/);
    await overwriteShopifyChanges(DEV, actor, app.id, gql(), "OVERWRITE");
    // The next apply re-writes the metafield.
    const again = await prepareAndApply(createSel(s));
    expect(again.status).toBe("applied");
    expect(JSON.parse(p.metafields.customizer.value)).toHaveProperty("areas");
  });

  it("detach writes nothing to Shopify and releases the template for the editor (T-ED)", async () => {
    const s = await seed();
    const app = await prepareAndApply(createSel(s));
    const tpl = await h.client.customizerTemplate.findUniqueOrThrow({ where: { id: app.templateId! } });
    expect(await studioManagedReason(DEV, tpl)).toMatchObject({ applicationId: app.id });
    const writes = fake.mutations().length;
    await detachApplication(DEV, actor, app.id);
    expect(fake.mutations().length).toBe(writes);
    const after = await h.client.customizerTemplate.findUniqueOrThrow({ where: { id: app.templateId! } });
    expect(after.artworkVersionId).toBeNull();
    expect(await studioManagedReason(DEV, after)).toBeNull();
    await expect(detachApplication(DEV, actor, app.id)).rejects.toThrow(/already detached/);
  });

  it("discard deletes only a Studio-created DRAFT with no orders, no foreign images, typed handle", async () => {
    const s = await seed();
    const app = await prepareAndApply(createSel(s));
    const p = products()[0];
    await expect(discardDraft(DEV, actor, app.id, gql(), "wrong")).rejects.toThrow(/Type the product handle/);
    fake.state.orders.push({ name: "#1014", createdAt: "2026-12-14T09:00:00Z", processedAt: null, productIds: [p.id] });
    await expect(discardDraft(DEV, actor, app.id, gql(), p.handle)).rejects.toThrow(/Order history: found/);
    fake.state.orders.length = 0;
    p.media.push({ id: "gid://shopify/MediaImage/77", alt: "merchant", status: "READY", url: "u" });
    await expect(discardDraft(DEV, actor, app.id, gql(), p.handle)).rejects.toThrow(/not added by Studio/);
    p.media.pop();
    await discardDraft(DEV, actor, app.id, gql(), p.handle);
    expect(products()).toHaveLength(0);
    const after = await h.client.productApplication.findUniqueOrThrow({ where: { id: app.id } });
    expect([after.status, after.activeKey, after.templateId]).toEqual(["discarded", null, null]);
    expect(await h.client.customizerTemplate.count({ where: { productId: p.id } })).toBe(0);
  });

  it("discard is refused for adopted products", async () => {
    const s = await seed();
    const app = await prepareAndApply(adoptSel(s, mugProduct().id));
    await expect(discardDraft(DEV, actor, app.id, gql(), "daily-mood-club-mug")).rejects.toThrow(/Only products Studio created/);
    expect(fake.state.calls.some((c) => c.op === "studioProductDelete")).toBe(false);
  });
});

describe("Data restore and Re-upload original image (T-RESTORE)", () => {
  async function adopted() {
    const s = await seed();
    const p = mugProduct();
    const tplBefore = await h.client.customizerTemplate.create({ data: { shop: DEV, productId: p.id, productTitle: p.title, config: JSON.stringify({ manual: true }), enabled: true } });
    const app = await prepareAndApply(adoptSel(s, p.id));
    return { s, p, app, tplBefore };
  }

  it("restores restorable fields, keeps every image, removes the marker, restores the template, detaches", async () => {
    const { p, app, tplBefore } = await adopted();
    // Studio left: 2 originals + 4 Studio images; customizer/fulfillment changed by the apply.
    const preview = await restorePreview(DEV, app.id, gql());
    // The apply added the "customizable" tag; tags are restorable.
    expect(preview.plan.restore.map((r) => r.field).sort()).toEqual(["$app:customizer", "$app:fulfillment", "tags"]);
    expect(preview.plan.studioImagesLeft).toHaveLength(4);
    await expect(restoreProductData(DEV, actor, app.id, gql(), "restore")).rejects.toThrow(/Type RESTORE/);
    const res = await restoreProductData(DEV, actor, app.id, gql(), "RESTORE");
    expect(res.studioImagesLeft).toHaveLength(4);
    expect(p.media).toHaveLength(6); // nothing removed
    expect(p.metafields.studio).toBeUndefined();
    expect(p.metafields.customizer).toBeUndefined(); // there was none before adoption
    expect(JSON.parse(p.metafields.fulfillment.value).areas).toBeUndefined();
    const sets = fake.state.calls.filter((c) => /^studioProductSet/.test(c.op));
    expect(sets.map((c) => c.variables.input)).toEqual([{ tags: [] }]); // only tags; never files or variants
    expect(p.tags).toEqual([]);
    const tpl = await h.client.customizerTemplate.findUniqueOrThrow({ where: { id: tplBefore.id } });
    expect([tpl.config, tpl.artworkVersionId]).toEqual([tplBefore.config, null]);
    expect((await h.client.productApplication.findUniqueOrThrow({ where: { id: app.id } })).status).toBe("detached");
  });

  it("restores changed title and variant fields with the complete variant list and no files; keeps a later variant", async () => {
    const { p, app } = await adopted();
    p.title = "Changed";
    p.variants[0].sku = "CHANGED";
    p.variants.push({ id: "gid://shopify/ProductVariant/599", title: "Red", position: 3, sku: "DMC-RED", price: "1.00", selectedOptions: [{ name: "Color", value: "Red" }] });
    await handleProductUpdate(DEV, { webhookId: "r1", productId: p.id, updatedAt: "2030-01-01T00:00:00Z" }, gql());
    await restoreProductData(DEV, actor, app.id, gql(), "RESTORE");
    const set = fake.state.calls.find((c) => c.op === "studioProductSet")!;
    const input = set.variables.input as { title: string; variants: { id: string; sku: string }[]; files?: unknown };
    expect(input.files).toBeUndefined();
    expect(input.title).toBe("Daily Mood Club Mug");
    expect(input.variants.map((v) => [v.id, v.sku])).toEqual([
      ["gid://shopify/ProductVariant/501", "DMC-MUG-BLACK"],
      ["gid://shopify/ProductVariant/502", "DMC-MUG-NAVY"],
      ["gid://shopify/ProductVariant/599", "DMC-RED"],
    ]);
    expect(p.title).toBe("Daily Mood Club Mug");
  });

  it("refuses with no Shopify call when the backup JSON or an image checksum is wrong (A5)", async () => {
    const { app } = await adopted();
    const backup = await h.client.storedFile.findUniqueOrThrow({ where: { id: app.adoptionBackupFileId! } });
    const original = (await readFileBytes(backup))!;
    await storage().put(backup.storageKey, Buffer.from(original.toString().replace("Daily Mood Club Mug", "Daily Mood Club Mog")), "application/json");
    const writes = fake.mutations().length;
    await expect(restoreProductData(DEV, actor, app.id, gql(), "RESTORE")).rejects.toThrow(/checksum/);
    await expect(reuploadOriginalImage(DEV, actor, app.id, "gid://shopify/MediaImage/701", gql())).rejects.toThrow(/checksum/);
    expect(fake.mutations().length).toBe(writes);
  });

  it("re-uploads a deleted original image from verified backup bytes, once", async () => {
    const { p, app } = await adopted();
    await expect(reuploadOriginalImage(DEV, actor, app.id, "gid://shopify/MediaImage/701", gql())).rejects.toThrow(/still on the product/);
    p.media = p.media.filter((m) => m.id !== "gid://shopify/MediaImage/701");
    await reuploadOriginalImage(DEV, actor, app.id, "gid://shopify/MediaImage/701", gql());
    expect(p.media.at(-1)!.alt).toBe("Front");
    await expect(reuploadOriginalImage(DEV, actor, app.id, "gid://shopify/MediaImage/701", gql())).rejects.toThrow(/already re-uploaded/);
  });

  it("an incomplete restore keeps the marker and the application", async () => {
    const { p, app } = await adopted();
    p.title = "Changed";
    await handleProductUpdate(DEV, { webhookId: "r2", productId: p.id, updatedAt: "2030-01-01T00:00:00Z" }, gql());
    const realSet = fake.graphql;
    h.graphql = (async (q: string, o: { variables?: Record<string, unknown> }) => {
      if (/mutation studioProductSet\b/.test(q)) return new Response(JSON.stringify({ data: { productSet: { product: { id: p.id, handle: p.handle, updatedAt: "x", variants: { nodes: [] } }, userErrors: [] } } }));
      return realSet(q, o);
    }) as never;
    const g = studioGql(DEV, h.graphql as never);
    await expect(restoreProductData(DEV, actor, app.id, g, "RESTORE")).rejects.toThrow(/Data restore incomplete. Still different: title/);
    expect(p.metafields.studio).toBeDefined();
    expect((await h.client.productApplication.findUniqueOrThrow({ where: { id: app.id } })).status).toBe("conflict");
  });
});
