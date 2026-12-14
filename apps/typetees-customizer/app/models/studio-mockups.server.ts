// Typetees Studio mockup generation on the existing job queue (Milestone 4).
//
//   requestMockups()   validates locked sources, creates or reuses one
//                      GeneratedMockup row per view × side × variant, and
//                      enqueues one render_mockup job per view for rows that
//                      still need rendering.
//   renderMockupJob()  the job: claims its rows, loads the view once from
//                      storage (checksums verified), renders every row with the
//                      mockup engine, validates and stores each image, and
//                      records it. Failed rows make the job throw so the queue
//                      retries; rows already done are never rendered again.
//
// Mockups are presentation only: stored as kind studio_mockup_render with no
// design, never read by the print pipeline (which only prints design files
// and studio_artwork masters).

import { createHash } from "node:crypto";
import sharp from "sharp";
import type { GeneratedMockup, Prisma } from "@prisma/client";
import db from "../db.server";
import { compileTemplateConfig } from "../studio/compile";
import { loadView, MOCKUP_ENGINE_VERSION, MOCKUP_RENDER_KIND, renderMockup, type PrintAreaGeometry } from "../studio/mockup/render.server";
import { parseMockupView, viewAssetKeys, type MockupViewConfig } from "../studio/mockup/view";
import { personalizeMasters, sampleLayers } from "../studio/mockup/personalize.server";
import { storage } from "../services/storage.server";
import { log } from "../services/logger.server";
import { canonicalJson } from "./snapshots.server";
import { readFileBytes, storeStudioFile } from "./files.server";
import { enqueue, LOCK_TIMEOUT_MS } from "./jobs.server";

/** Product categories the mockup pipeline supports so far (pilot: ceramic mug). */
export const MOCKUP_CATEGORIES = ["mug"] as const;

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

export class MockupRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MockupRequestError";
  }
}

export class MockupStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MockupStorageError";
  }
}

/** sha256 of a view config as stored in MockupTemplateView.configSha256. */
export function viewConfigSha256(config: unknown) {
  return sha256(canonicalJson(config));
}

// ---------------------------------------------------------------------------
// Storage destination check
// ---------------------------------------------------------------------------

/**
 * Where mockup images would be written, or an error when that destination is
 * not verified as development-only. Local disk (dev default, tests) is
 * allowed. An S3/R2 bucket is allowed only when STUDIO_MOCKUP_DEV_BUCKET names
 * exactly that bucket and the name doesn't look like production, so the
 * production bucket can never receive mockups, whatever else is configured.
 */
export function mockupWriteTarget(env: NodeJS.ProcessEnv = process.env) {
  const backend = storage();
  if (backend.name !== "s3") return { backend: backend.name };
  const bucket = env.S3_BUCKET ?? "";
  const allowed = env.STUDIO_MOCKUP_DEV_BUCKET ?? "";
  if (!bucket) throw new MockupStorageError("S3 storage without S3_BUCKET: refusing to write mockups.");
  if (/prod/i.test(bucket)) throw new MockupStorageError(`Bucket "${bucket}" looks like production: refusing to write mockups.`);
  if (bucket !== allowed) throw new MockupStorageError(`Bucket "${bucket}" is not verified for mockups (set STUDIO_MOCKUP_DEV_BUCKET to a development bucket).`);
  return { backend: "s3", bucket, prefix: env.S3_PREFIX ?? "" };
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

const VERSION_INCLUDE = {
  artwork: true,
  layers: { include: { file: true } },
  productBase: { include: { productionTemplates: true, variants: true } },
  customizationProfile: { include: { zones: true } },
} satisfies Prisma.ArtworkVersionInclude;

type LoadedVersion = Prisma.ArtworkVersionGetPayload<{ include: typeof VERSION_INCLUDE }>;

export async function lockedSources(shop: string, artworkVersionId: string, mockupTemplateId: string) {
  const version = await db.artworkVersion.findFirst({ where: { id: artworkVersionId, artwork: { shop } }, include: VERSION_INCLUDE });
  if (!version) throw new MockupRequestError("Artwork version not found.");
  if (!version.lockedAt || version.status !== "approved") throw new MockupRequestError("The artwork version must be approved (locked).");
  const base = version.productBase;
  if (!base.lockedAt || base.status !== "active") throw new MockupRequestError("The product base version must be active (locked).");
  if (!(MOCKUP_CATEGORIES as readonly string[]).includes(base.category)) {
    throw new MockupRequestError(`Mockups for "${base.category}" are not supported yet (pilot: ${MOCKUP_CATEGORIES.join(", ")}).`);
  }
  const profile = version.customizationProfile;
  if (profile && (!profile.lockedAt || profile.status !== "active")) throw new MockupRequestError("The customization profile version must be active (locked).");

  const template = await db.mockupTemplate.findFirst({
    where: { id: mockupTemplateId, shop },
    include: { views: { include: { assets: { include: { file: true } } }, orderBy: [{ sortOrder: "asc" }, { key: "asc" }] } },
  });
  if (!template) throw new MockupRequestError("Mockup template not found.");
  if (!template.lockedAt || template.status !== "active") throw new MockupRequestError("The mockup template version must be active (locked).");
  if (template.productBaseId !== base.id) throw new MockupRequestError("The mockup template is for a different product base version.");
  return { version, template };
}

export function printSetup(version: LoadedVersion) {
  const base = version.productBase;
  const profile = version.customizationProfile;
  // Areas and zones exactly as the customizer would use them (no artwork refs needed here).
  const compiled = compileTemplateConfig({
    shop: version.artwork.shop,
    productionTemplates: base.productionTemplates,
    layers: [],
    profile: profile ? { requireDesign: profile.requireDesign, zones: profile.zones } : null,
  });
  const printAreas: Record<string, PrintAreaGeometry> = {};
  for (const t of base.productionTemplates) printAreas[t.areaKey] = { widthMm: Number(t.widthMm), heightMm: Number(t.heightMm), wraps: t.wraps };
  const masters = new Map<string, LoadedVersion["layers"][number]>();
  for (const l of version.layers) if (l.role === "master") masters.set(l.areaKey, l);
  return { compiled, printAreas, masters };
}

export function parseStoredView(row: { key: string; config: unknown; configSha256: string }): MockupViewConfig {
  if (viewConfigSha256(row.config) !== row.configSha256) throw new MockupRequestError(`View ${row.key}: config doesn't match its checksum.`);
  return parseMockupView(row.config);
}

export function effectiveColours(view: MockupViewConfig, variantColours: unknown) {
  const given = variantColours && typeof variantColours === "object" ? (variantColours as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const f of view.colourFills) {
    const c = typeof given[f.key] === "string" ? (given[f.key] as string) : f.defaultColour;
    if (!/^#[0-9a-fA-F]{6}$/.test(c)) throw new MockupRequestError(`Variant colour for ${f.key} must be #RRGGBB.`);
    out[f.key] = c.toLowerCase();
  }
  return out;
}

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------

export interface MockupRequest {
  shop: string;
  artworkVersionId: string;
  mockupTemplateId: string;
  /** ProductBaseVariant keys; default: every enabled variant. */
  variantKeys?: string[];
  /** View keys; default: every view of the template. */
  viewKeys?: string[];
  /** Sample personalization (zone id → value); empty or null = plain artwork. */
  sample?: Record<string, string> | null;
}

export async function requestMockups(input: MockupRequest) {
  const { shop } = input;
  const { version, template } = await lockedSources(shop, input.artworkVersionId, input.mockupTemplateId);
  const { compiled, printAreas, masters } = printSetup(version);

  let variants = version.productBase.variants.filter((v) => v.enabled).sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key));
  if (input.variantKeys) {
    const unknown = input.variantKeys.filter((k) => !variants.some((v) => v.key === k));
    if (unknown.length) throw new MockupRequestError(`Unknown or disabled variants: ${unknown.join(", ")}.`);
    variants = variants.filter((v) => input.variantKeys!.includes(v.key));
  }
  if (!variants.length) throw new MockupRequestError("No variants to render.");

  let views = template.views;
  if (input.viewKeys) {
    const unknown = input.viewKeys.filter((k) => !views.some((v) => v.key === k));
    if (unknown.length) throw new MockupRequestError(`Unknown views: ${unknown.join(", ")}.`);
    views = views.filter((v) => input.viewKeys!.includes(v.key));
  }
  if (!views.length) throw new MockupRequestError("The mockup template has no views.");

  // Normalized sample (trimmed/uppercased like a customer save) so equal inputs hash equally.
  let sample: Record<string, string> | null = null;
  if (input.sample && Object.keys(input.sample).length) {
    if (!compiled.zones.length) throw new MockupRequestError("This artwork has no personalization zones.");
    sample = sampleLayers(compiled.zones, compiled.areas, input.sample).fields;
  }

  const masterShas: Record<string, string> = {};
  for (const [areaKey, layer] of masters) masterShas[areaKey] = layer.file.sha256;

  const rows: GeneratedMockup[] = [];
  const counts = { created: 0, reused: 0, requeued: 0, inProgress: 0 };
  const pendingByView = new Map<string, string[]>();
  for (const viewRow of views) {
    const view = parseStoredView(viewRow);
    const assetShas: Record<string, string> = {};
    for (const key of viewAssetKeys(view)) {
      const asset = viewRow.assets.find((a) => a.assetKey === key);
      if (!asset) throw new MockupRequestError(`View ${viewRow.key} is missing asset ${key}.`);
      assetShas[key] = asset.file.sha256;
    }
    for (const s of view.surfaces) {
      if (!printAreas[s.printAreaKey]) throw new MockupRequestError(`View ${viewRow.key} draws area "${s.printAreaKey}", which the product base doesn't have.`);
      if (!masters.has(s.printAreaKey)) throw new MockupRequestError(`The artwork version has no master for area "${s.printAreaKey}".`);
    }
    for (const side of view.sides) {
      for (const variant of variants) {
        const colours = effectiveColours(view, variant.mockupColours);
        const inputHash = sha256(canonicalJson({
          engine: MOCKUP_ENGINE_VERSION,
          artworkVersionId: version.id,
          viewId: viewRow.id,
          viewConfigSha256: viewRow.configSha256,
          assets: assetShas,
          masters: masterShas,
          printAreas,
          productBaseVariantId: variant.id,
          side: side.key,
          colours,
          sample,
        }));
        const { row, state } = await createOrReuse({
          shop,
          artworkVersionId: version.id,
          viewId: viewRow.id,
          productBaseVariantId: variant.id,
          sideKey: side.key,
          colours,
          sampleInputs: sample ?? {},
          inputHash,
          engineVersion: MOCKUP_ENGINE_VERSION,
        });
        counts[state]++;
        rows.push(row);
        if (state !== "reused") pendingByView.set(viewRow.id, [...(pendingByView.get(viewRow.id) ?? []), row.id]);
      }
    }
  }

  const jobs: string[] = [];
  for (const [viewId, ids] of pendingByView) {
    const sorted = [...ids].sort();
    const job = await enqueue("render_mockup", shop, { ids: sorted }, { dedupeKey: `mockup:${viewId}:${sha256(sorted.join(",")).slice(0, 24)}`, maxAttempts: 3 });
    jobs.push(job.id);
  }
  return { rows, jobs, ...counts };
}

async function createOrReuse(data: Prisma.GeneratedMockupUncheckedCreateInput): Promise<{ row: GeneratedMockup; state: "created" | "reused" | "requeued" | "inProgress" }> {
  const where = { shop_inputHash: { shop: data.shop, inputHash: data.inputHash } };
  let row = await db.generatedMockup.findUnique({ where });
  if (!row) {
    try {
      return { row: await db.generatedMockup.create({ data: { ...data, status: "queued" } }), state: "created" };
    } catch (err) {
      // Another request created it at the same moment.
      if ((err as { code?: string }).code !== "P2002") throw err;
      row = await db.generatedMockup.findUniqueOrThrow({ where });
    }
  }
  if (row.status === "done" && row.fileId) return { row, state: "reused" };
  if (row.status === "failed") {
    await db.generatedMockup.updateMany({ where: { id: row.id, status: "failed" }, data: { status: "queued", error: null } });
    return { row: await db.generatedMockup.findUniqueOrThrow({ where: { id: row.id } }), state: "requeued" };
  }
  return { row, state: "inProgress" };
}

// ---------------------------------------------------------------------------
// Job
// ---------------------------------------------------------------------------

export interface MockupJobStats {
  claimed: number;
  rendered: number;
  skipped: number;
  failed: number;
  loadMs: number;
  renders: { id: string; sideKey: string; renderMs: number; uploadMs: number; bytes: number; sha256: string; width: number; height: number; reusedFile: boolean }[];
}

/** Claims a row for this worker. Returns its claim stamp (updatedAt), or null. */
async function claim(id: string, now: Date) {
  const { count } = await db.generatedMockup.updateMany({
    where: {
      id,
      OR: [
        { status: { in: ["queued", "failed"] } },
        // A worker that died mid-render: take the row over after the job lock timeout.
        { status: "rendering", updatedAt: { lt: new Date(now.getTime() - LOCK_TIMEOUT_MS) } },
      ],
    },
    data: { status: "rendering", error: null },
  });
  if (count !== 1) return null;
  return (await db.generatedMockup.findUniqueOrThrow({ where: { id }, select: { updatedAt: true } })).updatedAt;
}

export async function readVerified(file: { id: string; storageKey: string; sha256: string }, what: string) {
  const bytes = await readFileBytes(file);
  if (!bytes) throw new Error(`${what} is missing from storage`);
  if (sha256(bytes) !== file.sha256) throw new Error(`${what} checksum mismatch`);
  return bytes;
}

export async function renderMockupJob(shop: string, payload: Record<string, unknown>, now = new Date()): Promise<MockupJobStats> {
  const ids = Array.isArray(payload.ids) ? payload.ids.filter((x): x is string => typeof x === "string") : [];
  const stats: MockupJobStats = { claimed: 0, rendered: 0, skipped: 0, failed: 0, loadMs: 0, renders: [] };
  const rows = await db.generatedMockup.findMany({ where: { shop, id: { in: ids } }, orderBy: [{ viewId: "asc" }, { sideKey: "asc" }, { createdAt: "asc" }] });

  const claimed: { row: GeneratedMockup; stamp: Date }[] = [];
  for (const row of rows) {
    if (row.status === "done" && row.fileId) {
      stats.skipped++;
      continue;
    }
    const stamp = await claim(row.id, now);
    if (stamp) claimed.push({ row, stamp });
    else stats.skipped++; // another worker has it
  }
  stats.claimed = claimed.length;
  if (!claimed.length) return stats;

  const errors: string[] = [];
  const fail = async (id: string, stamp: Date, err: unknown) => {
    const message = (err instanceof Error ? err.message : String(err)).slice(0, 2000);
    errors.push(message);
    stats.failed++;
    await db.generatedMockup.updateMany({ where: { id, status: "rendering", updatedAt: stamp }, data: { status: "failed", error: message } });
  };

  // Rows of one job share the artwork version, view and sample (one request, one view).
  const groups = new Map<string, typeof claimed>();
  for (const c of claimed) {
    const key = `${c.row.artworkVersionId}|${c.row.viewId}|${canonicalJson(c.row.sampleInputs)}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }

  for (const group of groups.values()) {
    const first = group[0].row;
    let prepared: Awaited<ReturnType<typeof prepareView>>;
    try {
      const t0 = performance.now();
      prepared = await prepareView(shop, first);
      stats.loadMs += Math.round(performance.now() - t0);
    } catch (err) {
      for (const c of group) await fail(c.row.id, c.stamp, err);
      continue;
    }
    for (const { row, stamp } of group) {
      try {
        stats.renders.push(await renderOne(shop, row, stamp, prepared));
        stats.rendered++;
      } catch (err) {
        await fail(row.id, stamp, err);
      }
    }
  }

  if (errors.length) {
    log.warn("studio.mockups_failed", { shop, failed: errors.length, of: claimed.length, error: errors[0] });
    // The queue retries the job; rows already done are skipped then.
    throw new Error(`${errors.length} of ${claimed.length} mockups failed: ${errors[0]}`);
  }
  log.info("studio.mockups_done", { shop, rendered: stats.rendered, loadMs: stats.loadMs });
  return stats;
}

async function prepareView(shop: string, row: GeneratedMockup) {
  const target = mockupWriteTarget(); // stop before rendering (and writing) when the destination isn't safe
  const viewRow = await db.mockupTemplateView.findUniqueOrThrow({ where: { id: row.viewId }, include: { assets: { include: { file: true } } } });
  const { version } = await lockedSources(shop, row.artworkVersionId, viewRow.mockupTemplateId);
  const { compiled, printAreas, masters: masterLayers } = printSetup(version);
  const view = parseStoredView(viewRow);

  const assets = new Map(viewRow.assets.map((a) => [a.assetKey, a.file]));
  const loaded = await loadView(view, async (key) => {
    const file = assets.get(key);
    if (!file) throw new Error(`asset ${key} is not attached to view ${viewRow.key}`);
    return readVerified(file, `Mockup asset ${viewRow.key}/${key}`);
  });

  let masters: Record<string, Buffer> = {};
  for (const s of view.surfaces) {
    const layer = masterLayers.get(s.printAreaKey);
    if (!layer) throw new Error(`no master for area ${s.printAreaKey}`);
    if (!masters[s.printAreaKey]) masters[s.printAreaKey] = await readVerified(layer.file, `Artwork master ${s.printAreaKey}`);
  }
  const sample = (row.sampleInputs ?? {}) as Record<string, string>;
  if (Object.keys(sample).length) masters = await personalizeMasters({ areas: compiled.areas, zones: compiled.zones, dpi: compiled.dpi, masters, sample });
  return { view, loaded, masters, printAreas, target };
}

async function renderOne(shop: string, row: GeneratedMockup, stamp: Date, p: Awaited<ReturnType<typeof prepareView>>) {
  const t0 = performance.now();
  const result = await renderMockup({ loaded: p.loaded, printAreas: p.printAreas, masters: p.masters, sideKey: row.sideKey, colours: row.colours as Record<string, string> });
  const renderMs = Math.round(performance.now() - t0);

  // Validate before storing: format, exact size, checksum.
  const meta = await sharp(result.image).metadata();
  const expectedFormat = p.view.output.format;
  if (meta.format !== expectedFormat) throw new Error(`render produced ${meta.format}, expected ${expectedFormat}`);
  if (meta.width !== p.view.output.size || meta.height !== p.view.output.size) {
    throw new Error(`render is ${meta.width}x${meta.height}, expected ${p.view.output.size}x${p.view.output.size}`);
  }
  const outSha = sha256(result.image);

  const t1 = performance.now();
  const mimeType = expectedFormat === "webp" ? "image/webp" : "image/jpeg";
  const { file, reused } = await storeStudioFile({ shop, kind: MOCKUP_RENDER_KIND, bytes: result.image, mimeType, sha256: outSha, width: meta.width, height: meta.height });
  const uploadMs = Math.round(performance.now() - t1);

  const { count } = await db.generatedMockup.updateMany({
    where: { id: row.id, status: "rendering", updatedAt: stamp },
    data: { status: "done", fileId: file.id, width: meta.width, height: meta.height, engineVersion: MOCKUP_ENGINE_VERSION, renderedAt: new Date(), error: null },
  });
  if (count !== 1) {
    // Another worker took the row over (we were too slow): leave its result, drop ours.
    if (!reused && !(await db.generatedMockup.count({ where: { fileId: file.id } }))) {
      await db.storedFile.delete({ where: { id: file.id } });
      await storage().delete(file.storageKey).catch(() => {});
    }
    throw new Error(`mockup ${row.id} was taken over by another worker`);
  }
  return { id: row.id, sideKey: row.sideKey, renderMs, uploadMs, bytes: result.image.length, sha256: outSha, width: meta.width, height: meta.height, reusedFile: reused };
}
