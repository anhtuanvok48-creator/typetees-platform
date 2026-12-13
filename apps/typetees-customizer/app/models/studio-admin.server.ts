// Typetees Studio admin (Milestone 5, dev only): what the Studio pages need on
// top of the Milestone 2–4 models. The ceramic mug import, the overview and
// artwork queries, approving an artwork version, and retrying failed mockups.
// Rendering itself stays in studio-mockups.server.ts (requestMockups + job).

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import db from "../db.server";
import { storeStudioFile } from "./files.server";
import { MockupRequestError, requestMockups, viewConfigSha256 } from "./studio-mockups.server";
import { parseMockupView, viewAssetKeys } from "../studio/mockup/view";
import { PRODUCTS } from "../../scripts/product-launch/catalog";
import { MUG_AREA } from "../../scripts/product-launch/art";

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** Studio pages exist only when STUDIO_ENABLED=true (off in production). */
export function studioEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.STUDIO_ENABLED === "true";
}

/** 404 for every Studio loader/action while the flag is off. */
export function requireStudio() {
  if (!studioEnabled()) throw new Response("Not found", { status: 404 });
}

export class StudioImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StudioImportError";
  }
}

// ---------------------------------------------------------------------------
// Ceramic mug import
// ---------------------------------------------------------------------------

export const MUG_IMPORT = {
  baseKey: "mug-11oz-two-tone",
  profileKey: "mood-name",
  artworkKey: "daily-mood-club-mug",
  templateKey: "mockups-design-md1231",
  variants: [
    { key: "white", supplierVariantCode: "PILOT-WHITE", mockupColours: {} },
    { key: "black", supplierVariantCode: "JSI85I", mockupColours: { handle: "#1b1c1f", inside: "#1b1c1f" } },
    { key: "navy", supplierVariantCode: "OBKU2B", mockupColours: { handle: "#1f2b4a", inside: "#1f2b4a" } },
  ],
} as const;

/** Local source files of the pilot (git-ignored template package, repo master). */
export function mugImportSources(env: NodeJS.ProcessEnv = process.env, cwd = process.cwd()) {
  // The app runs from apps/typetees-customizer; the repo root is two levels up.
  const root = path.resolve(cwd, "../..");
  return {
    templatesDir: env.STUDIO_MUG_TEMPLATES_DIR || path.join(root, "brand/mockup-assets/ceramic-mug/mockups-design-glossy-white-ceramic-mug/template-package"),
    masterPath: env.STUDIO_MUG_MASTER || path.join(root, "docs/product-launch/design/3-mug/production/wrap.png"),
  };
}

/**
 * Imports the ceramic mug pilot for a shop: Product Base v1 (White/Black/Navy,
 * locked), the wrap production template, the mood+name customization profile
 * (locked), Mockup Template v1 with its views and assets (locked), and the
 * artwork with version 1 as a DRAFT, to be approved in the admin.
 * Idempotent: rows that already exist are reused, never changed. Source files
 * are only read; stored files are deduplicated by checksum.
 */
export async function importMugPilot(input: { shop: string; templatesDir: string; masterPath: string; now?: Date; approveArtwork?: boolean }) {
  const { shop, templatesDir, masterPath } = input;
  const now = input.now ?? new Date();
  const mug = PRODUCTS.find((p) => p.key === "mug");
  if (!mug) throw new StudioImportError("The launch catalog has no mug.");
  if (!existsSync(masterPath)) throw new StudioImportError(`Artwork master not found: ${masterPath}`);
  if (!existsSync(templatesDir)) throw new StudioImportError(`Mug template package not found: ${templatesDir}`);
  const viewDirs = readdirSync(templatesDir).filter((d) => existsSync(path.join(templatesDir, d, "view.json"))).sort();
  if (!viewDirs.length) throw new StudioImportError(`No views (view.json) in ${templatesDir}`);

  const created = { base: false, profile: false, artwork: false, template: false };

  let base = await db.productBase.findUnique({ where: { shop_key_version: { shop, key: MUG_IMPORT.baseKey, version: 1 } } });
  if (!base) {
    base = await db.productBase.create({
      data: {
        shop,
        key: MUG_IMPORT.baseKey,
        version: 1,
        category: "mug",
        name: mug.supplier.name,
        supplier: "PrintDoors",
        supplierProductId: String(mug.supplier.productId),
        variants: { create: MUG_IMPORT.variants.map((v, i) => ({ ...v, optionValues: [v.key], sortOrder: i })) },
        productionTemplates: { create: [{ areaKey: "wrap", label: "Mug wrap", widthMm: MUG_AREA.w.toFixed(2), heightMm: MUG_AREA.h.toFixed(2), dpi: mug.dpi, wraps: true }] },
      },
    });
    base = await db.productBase.update({ where: { id: base.id }, data: { status: "active", lockedAt: now } });
    created.base = true;
  }

  let profile = await db.customizationProfile.findUnique({ where: { shop_key_version: { shop, key: MUG_IMPORT.profileKey, version: 1 } } });
  if (!profile) {
    profile = await db.customizationProfile.create({
      data: { shop, key: MUG_IMPORT.profileKey, version: 1, name: "Mood + name", zones: { create: mug.zones.map((z, i) => ({ key: z.id, areaKey: z.areaId, kind: z.kind, sortOrder: i, definition: z as never })) } },
    });
    profile = await db.customizationProfile.update({ where: { id: profile.id }, data: { status: "active", lockedAt: now } });
    created.profile = true;
  }

  let artwork = await db.artwork.findUnique({ where: { shop_key: { shop, key: MUG_IMPORT.artworkKey } } });
  if (!artwork) {
    artwork = await db.artwork.create({ data: { shop, key: MUG_IMPORT.artworkKey, title: mug.title } });
    created.artwork = true;
  }
  let version = await db.artworkVersion.findUnique({ where: { artworkId_version: { artworkId: artwork.id, version: 1 } } });
  if (!version) {
    const master = readFileSync(masterPath);
    const meta = await sharp(master).metadata();
    const file = (await storeStudioFile({ shop, kind: "studio_artwork", bytes: master, mimeType: "image/png", sha256: sha256(master), width: meta.width, height: meta.height })).file;
    version = await db.artworkVersion.create({
      data: { artworkId: artwork.id, version: 1, productBaseId: base.id, customizationProfileId: profile.id, artworkType: "panel_set", layers: { create: [{ areaKey: "wrap", key: "master", role: "master", fileId: file.id }] } },
    });
    created.artwork = true;
  }
  if (input.approveArtwork && version.status === "draft") version = (await approveArtworkVersion(shop, version.id, now)).version;

  let template = await db.mockupTemplate.findUnique({ where: { shop_key_version: { shop, key: MUG_IMPORT.templateKey, version: 1 } } });
  if (!template) {
    const views = [];
    for (const [i, d] of viewDirs.entries()) {
      const config = JSON.parse(readFileSync(path.join(templatesDir, d, "view.json"), "utf8"));
      const view = parseMockupView(config);
      const assets = [];
      for (const key of viewAssetKeys(view)) {
        const bytes = readFileSync(path.join(templatesDir, d, key));
        const mimeType = key.endsWith(".png") ? "image/png" : "application/octet-stream";
        const file = (await storeStudioFile({ shop, kind: "studio_mockup_asset", bytes, mimeType, sha256: sha256(bytes) })).file;
        assets.push({ assetKey: key, role: key.replace(/\..*$/, ""), fileId: file.id });
      }
      views.push({ key: d, label: view.label, kind: view.kind, sortOrder: i, config, configSha256: viewConfigSha256(config), assets: { create: assets } });
    }
    template = await db.mockupTemplate.create({ data: { shop, productBaseId: base.id, key: MUG_IMPORT.templateKey, version: 1, name: "Mockups Design glossy white ceramic mug", views: { create: views } } });
    template = await db.mockupTemplate.update({ where: { id: template.id }, data: { status: "active", lockedAt: now } });
    created.template = true;
  }

  return { base, profile, artwork, version, template, created };
}

// ---------------------------------------------------------------------------
// Approve
// ---------------------------------------------------------------------------

/**
 * Approves and locks a draft artwork version. Its product base (and profile,
 * if any) must already be locked, and every production area must have a
 * master layer. After this the version can never change (lock trigger).
 */
export async function approveArtworkVersion(shop: string, versionId: string, now = new Date()) {
  const version = await db.artworkVersion.findFirst({
    where: { id: versionId, artwork: { shop } },
    include: { layers: true, productBase: { include: { productionTemplates: true } }, customizationProfile: true },
  });
  if (!version) throw new MockupRequestError("Artwork version not found.");
  if (version.status === "approved" && version.lockedAt) return { version, changed: false };
  if (version.status !== "draft" || version.lockedAt) throw new MockupRequestError(`Only draft versions can be approved (this one is ${version.status}).`);
  if (!version.productBase.lockedAt || version.productBase.status !== "active") throw new MockupRequestError("The product base must be active and locked first.");
  const profile = version.customizationProfile;
  if (profile && (!profile.lockedAt || profile.status !== "active")) throw new MockupRequestError("The customization profile must be active and locked first.");
  const missing = version.productBase.productionTemplates.filter((t) => !version.layers.some((l) => l.areaKey === t.areaKey && l.role === "master")).map((t) => t.areaKey);
  if (missing.length) throw new MockupRequestError(`No master artwork for: ${missing.join(", ")}.`);
  const { count } = await db.artworkVersion.updateMany({ where: { id: version.id, status: "draft", lockedAt: null }, data: { status: "approved", lockedAt: now } });
  if (count !== 1) throw new MockupRequestError("The version changed while approving. Reload and try again.");
  return { version: await db.artworkVersion.findUniqueOrThrow({ where: { id: version.id } }), changed: true };
}

// ---------------------------------------------------------------------------
// Retry
// ---------------------------------------------------------------------------

/**
 * Queues the failed mockups of an artwork version again, through
 * requestMockups (same inputs → same rows, re-queued). Returns how many.
 */
export async function retryFailedMockups(shop: string, artworkVersionId: string) {
  const failed = await db.generatedMockup.findMany({
    where: { shop, artworkVersionId, status: "failed" },
    include: { view: { select: { key: true, mockupTemplateId: true } }, productBaseVariant: { select: { key: true } } },
  });
  // One request per (template, sample): the view and variant lists cover the failed rows.
  const groups = new Map<string, { mockupTemplateId: string; sample: Record<string, string>; views: Set<string>; variants: Set<string> }>();
  for (const r of failed) {
    const sample = (r.sampleInputs ?? {}) as Record<string, string>;
    const k = `${r.view.mockupTemplateId}|${JSON.stringify(sample)}`;
    const g = groups.get(k) ?? { mockupTemplateId: r.view.mockupTemplateId, sample, views: new Set(), variants: new Set() };
    g.views.add(r.view.key);
    if (r.productBaseVariant) g.variants.add(r.productBaseVariant.key);
    groups.set(k, g);
  }
  let requeued = 0;
  for (const g of groups.values()) {
    const res = await requestMockups({ shop, artworkVersionId, mockupTemplateId: g.mockupTemplateId, viewKeys: [...g.views], variantKeys: [...g.variants], sample: g.sample });
    requeued += res.requeued;
  }
  return { failed: failed.length, requeued };
}

// ---------------------------------------------------------------------------
// Queries for the pages
// ---------------------------------------------------------------------------

export async function studioOverview(shop: string) {
  const [bases, artworks, templates] = await Promise.all([
    db.productBase.findMany({ where: { shop }, orderBy: [{ key: "asc" }, { version: "desc" }], include: { variants: { orderBy: { sortOrder: "asc" } }, productionTemplates: true } }),
    db.artwork.findMany({
      where: { shop },
      orderBy: { createdAt: "desc" },
      include: { versions: { orderBy: { version: "desc" }, include: { productBase: { select: { key: true, version: true } }, _count: { select: { generatedMockups: true } } } } },
    }),
    db.mockupTemplate.findMany({ where: { shop }, orderBy: [{ key: "asc" }, { version: "desc" }], include: { productBase: { select: { key: true, version: true } }, views: { orderBy: { sortOrder: "asc" }, select: { key: true, label: true } } } }),
  ]);
  return { bases, artworks, templates };
}

export async function artworkDetail(shop: string, artworkId: string) {
  const artwork = await db.artwork.findFirst({
    where: { shop, id: artworkId },
    include: {
      versions: {
        orderBy: { version: "desc" },
        include: {
          layers: { include: { file: true } },
          productBase: { include: { variants: { orderBy: { sortOrder: "asc" } }, productionTemplates: true } },
          customizationProfile: { include: { zones: { orderBy: { sortOrder: "asc" } } } },
        },
      },
    },
  });
  if (!artwork) return null;
  const baseIds = [...new Set(artwork.versions.map((v) => v.productBaseId))];
  const templates = await db.mockupTemplate.findMany({
    where: { shop, productBaseId: { in: baseIds } },
    orderBy: [{ key: "asc" }, { version: "desc" }],
    include: { views: { orderBy: { sortOrder: "asc" }, select: { id: true, key: true, label: true } } },
  });
  const mockups = await db.generatedMockup.findMany({
    where: { shop, artworkVersionId: { in: artwork.versions.map((v) => v.id) } },
    orderBy: [{ createdAt: "asc" }],
    include: { view: { select: { key: true, label: true, sortOrder: true, mockupTemplateId: true } }, productBaseVariant: { select: { key: true, sortOrder: true } }, file: { select: { id: true, sha256: true, bytes: true } } },
  });
  return { artwork, templates, mockups };
}
