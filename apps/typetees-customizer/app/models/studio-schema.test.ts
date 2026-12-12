// Typetees Studio schema (Milestone 2): relations, versioning locks, snapshots
// and order immutability, against a throwaway PGlite database with every
// migration applied.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { h, pngBytes, proxyRequest, routeArgs, setupHarness, SHOP } from "../test/harness";
import { action as saveAction } from "../routes/proxy.designs";
import { action as uploadAction } from "../routes/proxy.uploads";
import { action as orderCreated } from "../routes/webhooks.orders.create";
import { action as compliance } from "../routes/webhooks.compliance";
import { upsertTemplate } from "./templates.server";
import { readFileBytes, storeStudioFile } from "./files.server";
import { anonymizeCustomer, setDesignStatus } from "./designs.server";
import { canonicalJson, printConfigFor, type OrderManifest, type TemplateSnapshotPayload } from "./snapshots.server";
import { defaultTemplateConfig, parseTemplateConfig, type PersonalizationZone } from "../customizer/schema";
import { runDueJobs } from "../worker.server";
import { enqueue } from "./jobs.server";
import { storage } from "../services/storage.server";
import { PRINT_RENDERER_VERSION } from "../services/print.server";

setupHarness();

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const LOCKED = /locked/;
const webhookRequest = () => new Request("https://app.test/webhooks", { method: "POST" });

async function studioFile(name: string, kind: Parameters<typeof storeStudioFile>[0]["kind"] = "studio_artwork") {
  const bytes = Buffer.from(`bytes of ${name}`);
  return (await storeStudioFile({ shop: SHOP, kind, bytes, mimeType: "image/png", sha256: sha(bytes), width: 10, height: 10 })).file;
}

function zone(over: Partial<PersonalizationZone> = {}): PersonalizationZone {
  return {
    id: "name", areaId: "wrap", label: "Name", kind: "text", options: [], placeholder: "", defaultValue: "", required: true,
    maxLength: 12, uppercase: true, font: "Bebas Neue", color: "#111111", box: { x: 0.1, y: 0.6, width: 0.4, height: 0.2 },
    maxSizePt: 48, minSizePt: 18, align: "center", rotation: 0, ...over,
  };
}

/** Base v1 (2 variants, 1 production template), profile v1 (1 zone), artwork v1 (1 layer), mockup template v1 (1 view, 1 asset). */
async function studioStack(opts: { artworkKey?: string } = {}) {
  const c = h.client;
  const base = await c.productBase.create({
    data: {
      shop: SHOP, key: "mug-11oz-pd", version: 1, category: "mug", name: "11 oz ceramic mug", supplier: "PrintDoors", supplierProductId: "6795",
      variants: {
        create: [
          { key: "white", optionValues: ["White"], supplierVariantCode: "PD-W", sortOrder: 0 },
          { key: "black-two-tone", optionValues: ["Black"], supplierVariantCode: "PD-B", mockupColours: { handle: "#1b1c1f", inside: "#1b1c1f" }, sortOrder: 1 },
        ],
      },
      productionTemplates: { create: [{ areaKey: "wrap", label: "Wrap", widthMm: "225", heightMm: "96.4", dpi: 300, wraps: true }] },
    },
    include: { variants: { orderBy: { sortOrder: "asc" } }, productionTemplates: true },
  });
  const profile = await c.customizationProfile.create({
    data: { shop: SHOP, key: "mood-name", version: 1, name: "Mood + name", zones: { create: [{ key: "name", areaKey: "wrap", kind: "text", definition: zone() as never }] } },
    include: { zones: true },
  });
  const artFile = await studioFile(`art-${opts.artworkKey ?? "daily-mood"}`);
  const artwork = await c.artwork.create({ data: { shop: SHOP, key: opts.artworkKey ?? "daily-mood", title: "Daily Mood Club" } });
  const version = await c.artworkVersion.create({
    data: {
      artworkId: artwork.id, version: 1, productBaseId: base.id, customizationProfileId: profile.id, artworkType: "panel_set",
      layers: { create: [{ areaKey: "wrap", key: "master", role: "master", fileId: artFile.id }] },
    },
    include: { layers: true },
  });
  const uv = await studioFile("uv.bin", "studio_mockup_asset");
  const mockupTemplate = await c.mockupTemplate.create({
    data: {
      shop: SHOP, productBaseId: base.id, key: "md1231", version: 1, name: "Mockups Design MD1231",
      views: { create: [{ key: "mug-view-1", label: "View 1", kind: "angled", config: { version: 1, key: "mug-view-1" }, configSha256: "a".repeat(64), assets: { create: [{ assetKey: "uv.bin", role: "uv", fileId: uv.id }] } }] },
    },
    include: { views: { include: { assets: true } } },
  });
  return { base, profile, artwork, version, artFile, mockupTemplate, view: mockupTemplate.views[0], uv };
}

describe("product base and variants", () => {
  it("keeps variants and production templates per base version with unique keys", async () => {
    const { base } = await studioStack();
    expect(base.variants.map((v) => v.key)).toEqual(["white", "black-two-tone"]);
    expect(base.productionTemplates[0]).toMatchObject({ areaKey: "wrap", dpi: 300, wraps: true });
    expect(base.productionTemplates[0].widthMm.toString()).toBe("225");
    await expect(h.client.productBaseVariant.create({ data: { productBaseId: base.id, key: "white", supplierVariantCode: "X" } })).rejects.toThrow();
    await expect(h.client.productBase.create({ data: { shop: SHOP, key: "mug-11oz-pd", version: 1, category: "mug", name: "dup", supplier: "PD", supplierProductId: "1" } })).rejects.toThrow();
    // A new version of the same key is a new row.
    const v2 = await h.client.productBase.create({ data: { shop: SHOP, key: "mug-11oz-pd", version: 2, category: "mug", name: "11 oz v2", supplier: "PrintDoors", supplierProductId: "6795" } });
    expect(v2.version).toBe(2);
  });

  it("cascades a draft base to its variants, and refuses to delete a base that templates or artworks use", async () => {
    const draft = await h.client.productBase.create({
      data: { shop: SHOP, key: "tumbler", version: 1, category: "tumbler", name: "Tumbler", supplier: "PD", supplierProductId: "1", variants: { create: [{ key: "silver", supplierVariantCode: "S" }] } },
    });
    await h.client.productBase.delete({ where: { id: draft.id } });
    expect(await h.client.productBaseVariant.count({ where: { productBaseId: draft.id } })).toBe(0);
    const { base } = await studioStack();
    await expect(h.client.productBase.delete({ where: { id: base.id } })).rejects.toThrow(); // RESTRICT from MockupTemplate / ArtworkVersion
  });

  it("freezes a locked base and its children", async () => {
    const { base } = await studioStack();
    await h.client.productBase.update({ where: { id: base.id }, data: { status: "active", lockedAt: new Date() } });
    await expect(h.client.productBase.update({ where: { id: base.id }, data: { name: "renamed" } })).rejects.toThrow(LOCKED);
    await expect(h.client.productBaseVariant.update({ where: { id: base.variants[0].id }, data: { supplierVariantCode: "NEW" } })).rejects.toThrow(LOCKED);
    await expect(h.client.productBaseVariant.create({ data: { productBaseId: base.id, key: "navy", supplierVariantCode: "PD-N" } })).rejects.toThrow(LOCKED);
    await expect(h.client.productionTemplate.update({ where: { id: base.productionTemplates[0].id }, data: { dpi: 150 } })).rejects.toThrow(LOCKED);
    await expect(h.client.productBase.update({ where: { id: base.id }, data: { lockedAt: null } })).rejects.toThrow(LOCKED);
    await expect(h.client.productBase.update({ where: { id: base.id }, data: { status: "draft" } })).rejects.toThrow(/draft/);
    await h.client.productBase.update({ where: { id: base.id }, data: { status: "retired" } }); // status may move on
  });
});

describe("artworks", () => {
  it("uses one product base for many artworks", async () => {
    const { base } = await studioStack();
    const other = await h.client.artwork.create({ data: { shop: SHOP, key: "coffee", title: "Powered by coffee" } });
    await h.client.artworkVersion.create({ data: { artworkId: other.id, version: 1, productBaseId: base.id, artworkType: "panel_set" } });
    const withArtworks = await h.client.productBase.findUniqueOrThrow({ where: { id: base.id }, include: { artworkVersions: { include: { artwork: true } } } });
    expect(withArtworks.artworkVersions.map((v) => v.artwork.key).sort()).toEqual(["coffee", "daily-mood"]);
  });

  it("versions artworks: a locked version and its layers are frozen, changes go into a new version", async () => {
    const { artwork, version, base, artFile } = await studioStack();
    await h.client.artworkVersion.update({ where: { id: version.id }, data: { status: "approved", lockedAt: new Date() } });
    await expect(h.client.artworkVersion.update({ where: { id: version.id }, data: { notes: "edit" } })).rejects.toThrow(LOCKED);
    await expect(h.client.artworkLayer.update({ where: { id: version.layers[0].id }, data: { x: 0.4 } })).rejects.toThrow(LOCKED);
    await expect(h.client.artworkLayer.create({ data: { artworkVersionId: version.id, areaKey: "wrap", key: "badge", role: "placed", fileId: artFile.id } })).rejects.toThrow(LOCKED);
    await expect(h.client.artworkLayer.delete({ where: { id: version.layers[0].id } })).rejects.toThrow(LOCKED);
    await expect(h.client.artworkVersion.delete({ where: { id: version.id } })).rejects.toThrow(LOCKED);
    await expect(h.client.artwork.delete({ where: { id: artwork.id } })).rejects.toThrow(LOCKED); // cascade hits the locked version
    await expect(h.client.artworkVersion.create({ data: { artworkId: artwork.id, version: 1, productBaseId: base.id, artworkType: "panel_set" } })).rejects.toThrow();

    const newFile = await studioFile("art-v2");
    const v2 = await h.client.artworkVersion.create({
      data: { artworkId: artwork.id, version: 2, productBaseId: base.id, artworkType: "panel_set", layers: { create: [{ areaKey: "wrap", key: "master", role: "master", fileId: newFile.id, x: 0.45, scale: 1.1, rotation: 2 }] } },
      include: { layers: true },
    });
    expect(v2.layers[0]).toMatchObject({ x: 0.45, y: 0.5, scale: 1.1, rotation: 2, opacity: 1, blendMode: "normal" });
    const v1 = await h.client.artworkVersion.findUniqueOrThrow({ where: { id: version.id }, include: { layers: true } });
    expect(v1.layers[0].fileId).toBe(artFile.id); // v1 untouched
  });

  it("refuses to delete a stored file that an artwork layer uses", async () => {
    const { artFile } = await studioStack();
    await expect(h.client.storedFile.delete({ where: { id: artFile.id } })).rejects.toThrow();
  });
});

describe("mockup templates", () => {
  it("versions templates and shares identical asset files across versions", async () => {
    const { mockupTemplate, view, uv, base } = await studioStack();
    await h.client.mockupTemplate.update({ where: { id: mockupTemplate.id }, data: { status: "active", lockedAt: new Date() } });
    await expect(h.client.mockupTemplateView.update({ where: { id: view.id }, data: { label: "x" } })).rejects.toThrow(LOCKED);
    await expect(h.client.mockupViewAsset.create({ data: { viewId: view.id, assetKey: "shading.png", role: "shading", fileId: uv.id } })).rejects.toThrow(LOCKED);
    await expect(h.client.mockupViewAsset.delete({ where: { id: view.assets[0].id } })).rejects.toThrow(LOCKED);

    const again = await storeStudioFile({ shop: SHOP, kind: "studio_mockup_asset", bytes: Buffer.from("bytes of uv.bin"), mimeType: "image/png", sha256: sha("bytes of uv.bin") });
    expect(again).toMatchObject({ reused: true });
    expect(again.file.id).toBe(uv.id);
    const v2 = await h.client.mockupTemplate.create({
      data: {
        shop: SHOP, productBaseId: base.id, key: "md1231", version: 2, name: "MD1231 (fixed masks)",
        views: { create: [{ key: "mug-view-1", label: "View 1", kind: "angled", config: { version: 1 }, configSha256: "b".repeat(64), assets: { create: [{ assetKey: "uv.bin", role: "uv", fileId: again.file.id }] } }] },
      },
      include: { views: { include: { assets: true } } },
    });
    expect(v2.views[0].assets[0].fileId).toBe(uv.id);
    expect(await h.client.storedFile.count({ where: { kind: "studio_mockup_asset" } })).toBe(1);
  });
});

describe("customization profiles", () => {
  it("stores zones as PersonalizationZone definitions that the customizer parser accepts", async () => {
    const { profile } = await studioStack();
    const config = defaultTemplateConfig();
    config.areas = [{ ...config.areas[0], id: "wrap", label: "Wrap" }];
    config.text.enabled = false; // locked (zone) products allow no free text or uploads
    config.images.enabled = false;
    config.zones = profile.zones.map((z) => z.definition as unknown as PersonalizationZone);
    const parsed = parseTemplateConfig(config);
    expect(parsed.ok ? null : parsed.errors).toBeNull();
    await expect(h.client.customizationZone.create({ data: { profileId: profile.id, key: "name", areaKey: "wrap", kind: "text", definition: {} } })).rejects.toThrow();
    await h.client.customizationProfile.update({ where: { id: profile.id }, data: { status: "active", lockedAt: new Date() } });
    await expect(h.client.customizationZone.update({ where: { id: profile.zones[0].id }, data: { definition: zone({ maxLength: 40 }) as never } })).rejects.toThrow(LOCKED);
  });
});

describe("generated mockups", () => {
  it("links artwork version, view and variant, and stores one row per input hash", async () => {
    const { version, view, base } = await studioStack();
    const file = await studioFile("render-1", "studio_mockup_render");
    const black = base.variants.find((v) => v.key === "black-two-tone")!;
    const m = await h.client.generatedMockup.create({
      data: { shop: SHOP, artworkVersionId: version.id, viewId: view.id, productBaseVariantId: black.id, sideKey: "left-panel", colours: black.mockupColours as never, inputHash: "h1", engineVersion: "mockup-engine/1", status: "done", fileId: file.id, width: 2048, height: 2048 },
      include: { artworkVersion: true, view: { include: { mockupTemplate: true } }, productBaseVariant: true, file: true },
    });
    expect(m.view.mockupTemplate.version).toBe(1);
    expect(m.productBaseVariant?.key).toBe("black-two-tone");
    expect(m.file?.kind).toBe("studio_mockup_render");
    expect(m.file?.designId).toBeNull(); // never a production artifact
    await expect(h.client.generatedMockup.create({ data: { shop: SHOP, artworkVersionId: version.id, viewId: view.id, inputHash: "h1", engineVersion: "mockup-engine/1" } })).rejects.toThrow();
    await expect(h.client.storedFile.delete({ where: { id: file.id } })).rejects.toThrow();
    // Deleting a draft artwork version removes its mockups (derived data).
    await h.client.artworkVersion.delete({ where: { id: version.id } });
    expect(await h.client.generatedMockup.count()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Snapshots and orders
// ---------------------------------------------------------------------------

async function studioTemplateAndSave(opts: { dpi?: number; withStudio?: boolean } = {}) {
  const config = defaultTemplateConfig();
  config.dpi = opts.dpi ?? 150;
  const template = await upsertTemplate(SHOP, { id: "gid://shopify/Product/42", title: "Daily Mood Mug" }, config);
  let stack: Awaited<ReturnType<typeof studioStack>> | null = null;
  if (opts.withStudio !== false) {
    stack = await studioStack();
    await h.client.artworkVersion.update({ where: { id: stack.version.id }, data: { status: "approved", lockedAt: new Date() } });
    const black = stack.base.variants.find((v) => v.key === "black-two-tone")!;
    await h.client.customizerTemplate.update({ where: { id: template.id }, data: { artworkVersionId: stack.version.id, studioVariantMap: { "gid://shopify/ProductVariant/7": black.id } } });
  }
  const form = new FormData();
  form.set("productId", "42");
  form.set("file", new File([(await pngBytes(2400, 1200)) as BlobPart], "logo.png"));
  const up = await (await uploadAction(routeArgs(proxyRequest("/proxy/uploads", { method: "POST", body: form })))).json();
  const res = await saveAction(routeArgs(proxyRequest("/proxy/designs", {
    method: "POST",
    body: JSON.stringify({
      productId: "42",
      variantId: "7",
      design: { areas: { front: [{ id: "i1", type: "image", uploadId: up.uploadId, x: 0.5, y: 0.4, width: 0.5, rotation: 5 }] } },
    }),
  })));
  const saved = (await res.json()) as { designId: string };
  return { saved, stack, uploadId: up.uploadId as string, config, templateId: template.id };
}

function orderPayload(designId: string, id = 1001) {
  return {
    id, admin_graphql_api_id: `gid://shopify/Order/${id}`, name: `#${id}`, created_at: "2026-12-12T10:00:00Z",
    line_items: [{ id: 1, admin_graphql_api_id: `gid://shopify/LineItem/${id}1`, product_id: 42, properties: [{ name: "_design_id", value: designId }] }],
  };
}

describe("template snapshots", () => {
  it("snapshots the template and Studio versions on save, content-addressed and deduplicated", async () => {
    const { saved, stack } = await studioTemplateAndSave();
    const design = await h.client.design.findUniqueOrThrow({ where: { id: saved.designId }, include: { templateSnapshot: true } });
    const snap = design.templateSnapshot!;
    const payload = snap.payload as unknown as TemplateSnapshotPayload;
    expect(snap.sha256).toBe(sha(canonicalJson(payload)));
    expect(payload.renderer.print).toBe(PRINT_RENDERER_VERSION);
    expect(payload.customizerTemplate.config.dpi).toBe(150);
    expect(payload.studio?.productBase).toMatchObject({ key: "mug-11oz-pd", version: 1 });
    expect(payload.studio?.productBase.productionTemplates[0]).toMatchObject({ areaKey: "wrap", widthMm: "225", heightMm: "96.4", dpi: 300, wraps: true });
    expect(payload.studio?.artworkVersion.layers[0].file).toMatchObject({ id: stack!.artFile.id, sha256: stack!.artFile.sha256, storageKey: stack!.artFile.storageKey });
    expect(payload.studio?.customizationProfile?.zones[0]).toMatchObject({ id: "name", maxLength: 12 });

    // Saving again against the same content reuses the snapshot row.
    await studioTemplateAndSave({ withStudio: false });
    expect(await h.client.templateSnapshot.count()).toBe(1);
  });

  it("rejects any update of a snapshot", async () => {
    const { saved } = await studioTemplateAndSave();
    const design = await h.client.design.findUniqueOrThrow({ where: { id: saved.designId } });
    await expect(h.client.templateSnapshot.update({ where: { id: design.templateSnapshotId! }, data: { schemaVersion: 2 } })).rejects.toThrow(/immutable/);
    await expect(h.client.templateSnapshot.delete({ where: { id: design.templateSnapshotId! } })).rejects.toThrow(); // still referenced
  });
});

describe("orders", () => {
  it("freezes the order line: manifest with checksums, and the design can no longer change", async () => {
    const { saved, uploadId } = await studioTemplateAndSave();
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "ORDERS_CREATE", payload: orderPayload(saved.designId) });
    await orderCreated(routeArgs(webhookRequest()));
    const design = await h.client.design.findUniqueOrThrow({ where: { id: saved.designId }, include: { templateSnapshot: true } });
    const manifest = design.orderManifest as unknown as OrderManifest;
    const upload = await h.client.storedFile.findUniqueOrThrow({ where: { id: uploadId } });
    expect(design.frozenAt).not.toBeNull();
    expect(manifest).toMatchObject({
      manifestVersion: 1,
      templateSnapshotId: design.templateSnapshotId,
      templateSnapshotSha256: design.templateSnapshot!.sha256,
      documentSha256: sha(design.document),
      shopifyVariantId: "gid://shopify/ProductVariant/7",
      rendererVersion: PRINT_RENDERER_VERSION,
    });
    expect(manifest.uploads).toEqual([{ id: upload.id, sha256: upload.sha256, storageKey: upload.storageKey, width: upload.width, height: upload.height }]);
    const black = await h.client.productBaseVariant.findFirstOrThrow({ where: { key: "black-two-tone" } });
    expect(manifest.productBaseVariantId).toBe(black.id);

    const immutable = /immutable/;
    await expect(h.client.design.update({ where: { id: design.id }, data: { document: "{}" } })).rejects.toThrow(immutable);
    await expect(h.client.design.update({ where: { id: design.id }, data: { variantId: "gid://shopify/ProductVariant/8" } })).rejects.toThrow(immutable);
    await expect(h.client.design.update({ where: { id: design.id }, data: { orderManifest: {} } })).rejects.toThrow(immutable);
    await expect(h.client.design.update({ where: { id: design.id }, data: { templateSnapshotId: null } })).rejects.toThrow(immutable);
    await expect(h.client.design.update({ where: { id: design.id }, data: { orderId: "gid://shopify/Order/9" } })).rejects.toThrow(immutable);
    // Fulfilment status and customer redact still work.
    await h.client.design.update({ where: { id: design.id }, data: { customerId: "555" } });
    expect(await setDesignStatus(SHOP, design.id, "printed")).toBe(true);
    expect(await anonymizeCustomer(SHOP, "555")).toBe(1);
  });

  it("prints an order from its snapshot after the template is edited, and leaves the old order's files unchanged", async () => {
    const { saved } = await studioTemplateAndSave({ dpi: 150, withStudio: false });
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "ORDERS_CREATE", payload: orderPayload(saved.designId) });
    await orderCreated(routeArgs(webhookRequest()));
    await runDueJobs();
    const first = await h.client.storedFile.findFirstOrThrow({ where: { designId: saved.designId, kind: "print_png" } });
    expect([first.width, first.height]).toEqual([1800, 2250]);
    const firstBytes = await readFileBytes(first);

    // Admin edits the template: DPI 150 -> 300.
    const edited = defaultTemplateConfig();
    edited.dpi = 300;
    await upsertTemplate(SHOP, { id: "gid://shopify/Product/42", title: "Daily Mood Mug" }, edited);

    // Regenerating the old order still uses its frozen snapshot.
    await enqueue("render_design", SHOP, { designId: saved.designId }, { dedupeKey: `rerender:${saved.designId}` });
    await runDueJobs();
    const again = await h.client.storedFile.findFirstOrThrow({ where: { designId: saved.designId, kind: "print_png" } });
    expect([again.width, again.height]).toEqual([1800, 2250]);
    expect(again.sha256).toBe(first.sha256);
    expect(Buffer.compare((await readFileBytes(again))!, firstBytes!)).toBe(0);
  });

  it("keeps designs ordered before snapshots existed on the live template, unchanged", async () => {
    const { templateId, config } = await studioTemplateAndSave({ dpi: 150, withStudio: false });
    // An order line from before this migration: no snapshot, no manifest.
    const legacy = await h.client.design.create({
      data: {
        shop: SHOP, templateId, productId: "gid://shopify/Product/42", accessToken: "legacy-token", status: "ordered",
        orderId: "gid://shopify/Order/500", orderName: "#500", lineItemId: "gid://shopify/LineItem/500", orderedAt: new Date("2026-12-01"),
        document: JSON.stringify({ version: 1, areas: { front: [{ id: "t1", type: "text", text: "OLD", font: "Bebas Neue", color: "#000000", sizePt: 40, align: "center", x: 0.5, y: 0.5, rotation: 0 }] } }),
      },
      include: { template: true },
    });
    expect(legacy.templateSnapshotId).toBeNull();
    expect(printConfigFor(legacy).dpi).toBe(config.dpi);
    await enqueue("render_design", SHOP, { designId: legacy.id }, { dedupeKey: `render:${legacy.id}` });
    await runDueJobs();
    const png = await h.client.storedFile.findFirstOrThrow({ where: { designId: legacy.id, kind: "print_png" } });
    expect([png.width, png.height]).toEqual([1800, 2250]);
    const after = await h.client.design.findUniqueOrThrow({ where: { id: legacy.id } });
    expect([after.document, after.templateSnapshotId, after.orderManifest]).toEqual([legacy.document, null, null]);
    // Its content is protected too.
    await expect(h.client.design.update({ where: { id: legacy.id }, data: { document: "{}" } })).rejects.toThrow(/immutable/);
  });

  it("gives a reorder copy the same snapshot and its own manifest", async () => {
    const { saved } = await studioTemplateAndSave();
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "ORDERS_CREATE", payload: orderPayload(saved.designId) });
    await orderCreated(routeArgs(webhookRequest()));
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "ORDERS_CREATE", payload: orderPayload(saved.designId, 2002) });
    await orderCreated(routeArgs(webhookRequest()));
    const original = await h.client.design.findUniqueOrThrow({ where: { id: saved.designId } });
    const copy = await h.client.design.findFirstOrThrow({ where: { orderId: "gid://shopify/Order/2002" } });
    expect(copy.templateSnapshotId).toBe(original.templateSnapshotId);
    expect((copy.orderManifest as unknown as OrderManifest).documentSha256).toBe((original.orderManifest as unknown as OrderManifest).documentSha256);
    expect(copy.frozenAt).not.toBeNull();
  });
});

describe("shop/redact", () => {
  it("removes Studio rows (locked ones included), snapshots and their stored bytes", async () => {
    const { saved, stack } = await studioTemplateAndSave();
    await h.client.mockupTemplate.update({ where: { id: stack!.mockupTemplate.id }, data: { lockedAt: new Date(), status: "active" } });
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "ORDERS_CREATE", payload: orderPayload(saved.designId) });
    await orderCreated(routeArgs(webhookRequest()));
    h.webhook.mockResolvedValue({ shop: SHOP, topic: "SHOP_REDACT", payload: {} });
    await compliance(routeArgs(webhookRequest()));
    for (const t of ["productBase", "artwork", "artworkVersion", "mockupTemplate", "customizationProfile", "generatedMockup", "templateSnapshot", "design", "storedFile"] as const) {
      expect(await (h.client[t] as unknown as { count: () => Promise<number> }).count(), t).toBe(0);
    }
    expect(await storage().get(stack!.artFile.storageKey)).toBeNull();
  });
});
