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
import type { SpecInput, SpecZone } from "../studio/design-spec";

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
// New version
// ---------------------------------------------------------------------------

export class ArtworkVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArtworkVersionError";
  }
}

/** Largest print master accepted for a new version. */
export const MAX_MASTER_BYTES = 60 * 1024 * 1024;

/**
 * Creates the next DRAFT version of an artwork from new print master files.
 * Everything else (product base, personalization profile, type, print
 * profile) is copied from the latest version, so only the artwork changes.
 * A master must be a PNG of exactly the same pixel size as the master it
 * replaces; an area without a new file keeps its current master. Refused
 * while a draft exists, and when no master actually changes.
 */
export async function createArtworkVersion(
  shop: string,
  artworkId: string,
  input: { masters: Record<string, Buffer>; notes?: string; createdBy?: string },
) {
  const artwork = await db.artwork.findFirst({
    where: { shop, id: artworkId },
    include: { versions: { orderBy: { version: "desc" }, take: 1, include: { layers: { include: { file: true } }, productBase: { include: { productionTemplates: true } } } } },
  });
  if (!artwork) throw new ArtworkVersionError("Artwork not found.");
  const latest = artwork.versions[0];
  if (!latest) throw new ArtworkVersionError("This artwork has no version to start from.");
  const draft = await db.artworkVersion.findFirst({ where: { artworkId, status: "draft" }, orderBy: { version: "desc" } });
  if (draft) throw new ArtworkVersionError(`v${draft.version} is still a draft. Approve it before creating another version.`);

  const masters = latest.layers.filter((l) => l.role === "master");
  const unknown = Object.keys(input.masters).filter((a) => !masters.some((l) => l.areaKey === a));
  if (unknown.length) throw new ArtworkVersionError(`No print area named ${unknown.join(", ")}.`);
  const notes = (input.notes ?? "").trim();
  if (notes.length > 500) throw new ArtworkVersionError("Keep the notes under 500 characters.");

  const layers: { areaKey: string; key: string; role: string; fileId: string }[] = [];
  let changed = 0;
  for (const l of latest.layers) {
    const bytes = l.role === "master" ? input.masters[l.areaKey] : undefined;
    if (!bytes?.length) {
      layers.push({ areaKey: l.areaKey, key: l.key, role: l.role, fileId: l.fileId });
      continue;
    }
    const area = latest.productBase.productionTemplates.find((t) => t.areaKey === l.areaKey);
    if (!area) throw new ArtworkVersionError(`The product base has no ${l.areaKey} print area.`);
    const master = await normalizeMaster(bytes, area);
    if (master.sha256 !== l.file.sha256) changed++;
    const file = (await storeStudioFile({ shop, kind: "studio_artwork", bytes: master.bytes, mimeType: "image/png", sha256: master.sha256, width: master.width, height: master.height })).file;
    layers.push({ areaKey: l.areaKey, key: l.key, role: l.role, fileId: file.id });
  }
  if (!changed) throw new ArtworkVersionError(`Upload a new print master: this is the same artwork as v${latest.version}.`);

  try {
    return await db.artworkVersion.create({
      data: {
        artworkId,
        version: latest.version + 1,
        productBaseId: latest.productBaseId,
        customizationProfileId: latest.customizationProfileId,
        artworkType: latest.artworkType,
        printProfile: latest.printProfile as never,
        notes,
        createdBy: input.createdBy ?? null,
        layers: { create: layers },
      },
    });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") throw new ArtworkVersionError("Another version was created at the same time. Reload and try again.");
    throw err;
  }
}

/** Pixel size a master must have for a production area (mm at the area's dpi). */
export function masterPixels(t: { widthMm: unknown; heightMm: unknown; dpi: number }) {
  return { width: Math.round((Number(t.widthMm) / 25.4) * t.dpi), height: Math.round((Number(t.heightMm) / 25.4) * t.dpi) };
}

/** Lowest resolution accepted for an uploaded master (CLAUDE.md §4: 300 dpi at final size). */
export const MIN_UPLOAD_DPI = 300;

/**
 * Turns an uploaded image into the print master for a production area: a
 * PNG at the area's exact pixel size (mm at its dpi). PNG, JPG and WebP are
 * accepted when their proportions match the area within 1% and they have at
 * least 300 dpi at the printed size; anything else is scaled to the exact
 * size (an AI image at 21:9 fits a mug wrap). An exact-size PNG is kept
 * byte for byte.
 */
export async function normalizeMaster(bytes: Buffer, t: { areaKey: string; widthMm: unknown; heightMm: unknown; dpi: number }) {
  const label = t.areaKey;
  if (bytes.length > MAX_MASTER_BYTES) throw new ArtworkVersionError(`The ${label} file is larger than ${MAX_MASTER_BYTES / 1024 / 1024} MB.`);
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(bytes).metadata();
  } catch {
    throw new ArtworkVersionError(`The ${label} file isn't a readable image.`);
  }
  if (!meta.format || !["png", "jpeg", "webp"].includes(meta.format)) throw new ArtworkVersionError(`The ${label} file must be a PNG, JPG or WebP image.`);
  const want = masterPixels(t);
  const min = masterPixels({ ...t, dpi: MIN_UPLOAD_DPI });
  const w = meta.width ?? 0, h = meta.height ?? 0;
  const ratio = want.width / want.height;
  if (!w || !h || Math.abs(w / h - ratio) / ratio > 0.01) {
    throw new ArtworkVersionError(`The ${label} file must have the print area's proportions, ${want.width}×${want.height} px (${ratio.toFixed(2)}:1); this file is ${w}×${h} px.`);
  }
  if (w < min.width || h < min.height) {
    throw new ArtworkVersionError(`The ${label} file is too small to print sharply: at least ${min.width}×${min.height} px (${MIN_UPLOAD_DPI} dpi), best ${want.width}×${want.height} px; this file is ${w}×${h} px.`);
  }
  if (meta.format === "png" && w === want.width && h === want.height) return { bytes, sha256: sha256(bytes), width: w, height: h, resized: false };
  const out = await sharp(bytes).rotate().resize(want.width, want.height, { fit: "cover" }).toColorspace("srgb").withMetadata({ density: t.dpi }).png().toBuffer();
  return { bytes: out, sha256: sha256(out), width: want.width, height: want.height, resized: true };
}

export const ARTWORK_TYPES = ["panel_set", "placed_graphic", "pattern_tile"] as const;

/** "Cat Mom Mug!" → "cat-mom-mug" */
export function artworkKeyFrom(title: string) {
  return title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

/**
 * Creates a new artwork with a DRAFT v1 on the latest active, locked version
 * of a product base. One PNG master per production area, at the area's exact
 * pixel size (mm at its dpi). Personalization is off unless a locked profile
 * key is given: a profile's zones sit at fixed places on the artwork, so it
 * only fits artworks laid out for it.
 */
export async function createArtwork(
  shop: string,
  input: { title: string; key?: string; baseKey: string; profileKey?: string | null; artworkType?: string; masters: Record<string, Buffer>; notes?: string; createdBy?: string },
) {
  const title = input.title.trim();
  if (!title || title.length > 120) throw new ArtworkVersionError("Give the artwork a title (up to 120 characters).");
  const key = input.key?.trim() || artworkKeyFrom(title);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(key) || key.length > 60) throw new ArtworkVersionError(`"${key}" isn't a valid key (lowercase letters, digits and dashes).`);
  const artworkType = input.artworkType ?? "panel_set";
  if (!(ARTWORK_TYPES as readonly string[]).includes(artworkType)) throw new ArtworkVersionError(`Artwork type must be one of ${ARTWORK_TYPES.join(", ")}.`);
  const notes = (input.notes ?? "").trim();
  if (notes.length > 500) throw new ArtworkVersionError("Keep the notes under 500 characters.");
  if (await db.artwork.findUnique({ where: { shop_key: { shop, key } } })) throw new ArtworkVersionError(`An artwork with the key "${key}" already exists. Use a new version of it instead.`);

  const base = await db.productBase.findFirst({
    where: { shop, key: input.baseKey, status: "active", lockedAt: { not: null } },
    orderBy: { version: "desc" },
    include: { productionTemplates: true },
  });
  if (!base) throw new ArtworkVersionError(`No active, locked product base "${input.baseKey}".`);
  let profileId: string | null = null;
  if (input.profileKey) {
    const profile = await db.customizationProfile.findFirst({ where: { shop, key: input.profileKey, status: "active", lockedAt: { not: null } }, orderBy: { version: "desc" } });
    if (!profile) throw new ArtworkVersionError(`No active, locked personalization profile "${input.profileKey}".`);
    profileId = profile.id;
  }

  const unknown = Object.keys(input.masters).filter((a) => !base.productionTemplates.some((t) => t.areaKey === a));
  if (unknown.length) throw new ArtworkVersionError(`No print area named ${unknown.join(", ")} on ${base.key}.`);
  const layers: { areaKey: string; key: string; role: string; fileId: string }[] = [];
  for (const t of base.productionTemplates) {
    const bytes = input.masters[t.areaKey];
    if (!bytes?.length) throw new ArtworkVersionError(`A ${t.areaKey} master is required.`);
    const master = await normalizeMaster(bytes, t);
    const file = (await storeStudioFile({ shop, kind: "studio_artwork", bytes: master.bytes, mimeType: "image/png", sha256: master.sha256, width: master.width, height: master.height })).file;
    layers.push({ areaKey: t.areaKey, key: "master", role: "master", fileId: file.id });
  }

  try {
    return await db.artwork.create({
      data: {
        shop,
        key,
        title,
        versions: { create: [{ version: 1, productBaseId: base.id, customizationProfileId: profileId, artworkType, notes, createdBy: input.createdBy ?? null, layers: { create: layers } }] },
      },
      include: { versions: true },
    });
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") throw new ArtworkVersionError(`An artwork with the key "${key}" already exists.`);
    throw err;
  }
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

// ---------------------------------------------------------------------------
// Design spec
// ---------------------------------------------------------------------------

/** Active, locked personalization profiles whose zones all fit the base's print areas. */
export async function profilesForBase(shop: string, areaKeys: string[]) {
  const profiles = await db.customizationProfile.findMany({
    where: { shop, status: "active", lockedAt: { not: null } },
    orderBy: [{ key: "asc" }, { version: "desc" }],
    include: { zones: { orderBy: { sortOrder: "asc" } } },
  });
  return profiles.filter((p) => p.zones.length && p.zones.every((z) => areaKeys.includes(z.areaKey)));
}

/** Everything designSpecMarkdown / designGuideSvg need for one base (and optional profile). */
export async function designSpecInput(shop: string, baseId: string, profileKey?: string | null): Promise<SpecInput | null> {
  const base = await db.productBase.findFirst({
    where: { shop, id: baseId },
    include: { variants: { where: { enabled: true }, orderBy: { sortOrder: "asc" } }, productionTemplates: { orderBy: { sortOrder: "asc" } } },
  });
  if (!base) return null;
  const areas = base.productionTemplates.map((t) => ({
    areaKey: t.areaKey,
    label: t.label,
    widthMm: Number(t.widthMm),
    heightMm: Number(t.heightMm),
    dpi: t.dpi,
    bleedMm: t.bleedMm === null ? null : Number(t.bleedMm),
    safeInsetMm: t.safeInsetMm === null ? null : Number(t.safeInsetMm),
    wraps: t.wraps,
  }));
  let profile: SpecInput["profile"] = null;
  if (profileKey) {
    const p = (await profilesForBase(shop, areas.map((a) => a.areaKey))).find((x) => x.key === profileKey);
    if (!p) throw new ArtworkVersionError(`No active personalization profile "${profileKey}" for this product base.`);
    profile = { key: p.key, version: p.version, name: p.name, zones: p.zones.map((z) => z.definition as unknown as SpecZone) };
  }
  return {
    base: { key: base.key, version: base.version, name: base.name, category: base.category, supplier: base.supplier, supplierProductId: base.supplierProductId },
    variants: base.variants.map((v) => ({ key: v.key, mockupColours: (v.mockupColours ?? {}) as Record<string, string> })),
    areas,
    profile,
  };
}
