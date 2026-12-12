// Template snapshots and order manifests (Typetees Studio, Milestone 2).
//
// A TemplateSnapshot is an immutable, content-addressed copy of everything a
// design needs from the template side to rebuild its print files: the compiled
// TemplateConfig and, for Studio templates, the pinned product base version,
// variants, production templates, artwork layers (with file checksums) and
// customization zones. Identical content is stored once per shop.
//
// The order manifest is written once per order line (on Design) and pins the
// snapshot, the customer document, upload checksums and the renderer version.
// The database rejects any later change (triggers in the studio_foundation
// migration).

import { createHash } from "node:crypto";
import type { CustomizerTemplate, Design, Prisma, TemplateSnapshot } from "@prisma/client";
import db from "../db.server";
import { readTemplateConfig, uploadIdsOf, type DesignDocument, type TemplateConfig } from "../customizer/schema";
import { PRINT_RENDERER_VERSION } from "../services/print.server";

export const SNAPSHOT_SCHEMA_VERSION = 1;
export const ORDER_MANIFEST_VERSION = 1;

type Json = Prisma.JsonValue;

/** JSON with object keys sorted, so equal content always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");

const decimal = (v: Prisma.Decimal | null) => (v === null ? null : v.toString());

export interface TemplateSnapshotPayload {
  schemaVersion: number;
  renderer: { print: string };
  customizerTemplate: { id: string; productId: string; config: TemplateConfig };
  studio: StudioSnapshot | null;
}

export interface StudioSnapshot {
  variantMap: Json;
  productBase: {
    id: string; key: string; version: number; category: string; supplier: string; supplierProductId: string;
    supplierCode: string | null; specs: Json;
    variants: { id: string; key: string; optionValues: Json; supplierVariantCode: string; mockupColours: Json }[];
    productionTemplates: {
      id: string; areaKey: string; widthMm: string; heightMm: string; dpi: number; bleedMm: string | null;
      safeInsetMm: string | null; wraps: boolean; supplierViewId: string | null; constraints: Json;
      templateFile: FileRef | null;
    }[];
  };
  artworkVersion: {
    id: string; artworkId: string; artworkKey: string; version: number; artworkType: string; printProfile: Json;
    layers: {
      areaKey: string; key: string; role: string; zIndex: number; x: number; y: number; scale: number;
      rotation: number; opacity: number; blendMode: string; dpi: number | null; file: FileRef;
    }[];
  };
  customizationProfile: { id: string; key: string; version: number; requireDesign: boolean; zones: Json[] } | null;
}

interface FileRef { id: string; storageKey: string; sha256: string; mimeType: string; width: number; height: number; bytes: number }
const fileRef = (f: FileRef): FileRef => ({ id: f.id, storageKey: f.storageKey, sha256: f.sha256, mimeType: f.mimeType, width: f.width, height: f.height, bytes: f.bytes });

async function studioSnapshot(template: Pick<CustomizerTemplate, "artworkVersionId" | "studioVariantMap">): Promise<StudioSnapshot | null> {
  if (!template.artworkVersionId) return null;
  const v = await db.artworkVersion.findUnique({
    where: { id: template.artworkVersionId },
    include: {
      artwork: true,
      layers: { include: { file: true }, orderBy: [{ areaKey: "asc" }, { zIndex: "asc" }, { key: "asc" }] },
      productBase: {
        include: {
          variants: { orderBy: [{ sortOrder: "asc" }, { key: "asc" }] },
          productionTemplates: { include: { templateFile: true }, orderBy: [{ sortOrder: "asc" }, { areaKey: "asc" }] },
        },
      },
      customizationProfile: { include: { zones: { orderBy: [{ sortOrder: "asc" }, { key: "asc" }] } } },
    },
  });
  if (!v) throw new Error(`Artwork version ${template.artworkVersionId} not found`);
  const b = v.productBase;
  const p = v.customizationProfile;
  return {
    variantMap: template.studioVariantMap ?? {},
    productBase: {
      id: b.id, key: b.key, version: b.version, category: b.category, supplier: b.supplier,
      supplierProductId: b.supplierProductId, supplierCode: b.supplierCode, specs: b.specs,
      variants: b.variants.map((x) => ({ id: x.id, key: x.key, optionValues: x.optionValues, supplierVariantCode: x.supplierVariantCode, mockupColours: x.mockupColours })),
      productionTemplates: b.productionTemplates.map((t) => ({
        id: t.id, areaKey: t.areaKey, widthMm: decimal(t.widthMm)!, heightMm: decimal(t.heightMm)!, dpi: t.dpi,
        bleedMm: decimal(t.bleedMm), safeInsetMm: decimal(t.safeInsetMm), wraps: t.wraps, supplierViewId: t.supplierViewId,
        constraints: t.constraints, templateFile: t.templateFile ? fileRef(t.templateFile) : null,
      })),
    },
    artworkVersion: {
      id: v.id, artworkId: v.artworkId, artworkKey: v.artwork.key, version: v.version, artworkType: v.artworkType, printProfile: v.printProfile,
      layers: v.layers.map((l) => ({
        areaKey: l.areaKey, key: l.key, role: l.role, zIndex: l.zIndex, x: l.x, y: l.y, scale: l.scale,
        rotation: l.rotation, opacity: l.opacity, blendMode: l.blendMode, dpi: l.dpi, file: fileRef(l.file),
      })),
    },
    customizationProfile: p ? { id: p.id, key: p.key, version: p.version, requireDesign: p.requireDesign, zones: p.zones.map((z) => z.definition) } : null,
  };
}

export async function buildTemplateSnapshotPayload(
  template: Pick<CustomizerTemplate, "id" | "productId" | "artworkVersionId" | "studioVariantMap">,
  config: TemplateConfig,
): Promise<TemplateSnapshotPayload> {
  return {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    renderer: { print: PRINT_RENDERER_VERSION },
    customizerTemplate: { id: template.id, productId: template.productId, config },
    studio: await studioSnapshot(template),
  };
}

/** Finds or creates the snapshot for this exact content. Safe under concurrency. */
export async function ensureTemplateSnapshot(shop: string, payload: TemplateSnapshotPayload): Promise<TemplateSnapshot> {
  const json = canonicalJson(payload);
  const sha256 = sha256Hex(json);
  const existing = await db.templateSnapshot.findUnique({ where: { shop_sha256: { shop, sha256 } } });
  if (existing) return existing;
  try {
    return await db.templateSnapshot.create({
      data: { shop, sha256, schemaVersion: payload.schemaVersion, payload: JSON.parse(json) as Prisma.InputJsonValue },
    });
  } catch (err) {
    const again = await db.templateSnapshot.findUnique({ where: { shop_sha256: { shop, sha256 } } });
    if (again) return again; // created by a concurrent save
    throw err;
  }
}

/** Snapshot for a template row as it is now. */
export async function snapshotTemplate(
  shop: string,
  template: Pick<CustomizerTemplate, "id" | "productId" | "artworkVersionId" | "studioVariantMap">,
  config: TemplateConfig,
) {
  return ensureTemplateSnapshot(shop, await buildTemplateSnapshotPayload(template, config));
}

/** The TemplateConfig to print with: the snapshot when the design has one, else the live template. */
export function printConfigFor(design: { templateSnapshot?: Pick<TemplateSnapshot, "payload"> | null; template: Pick<CustomizerTemplate, "config"> }): TemplateConfig {
  const payload = design.templateSnapshot?.payload as unknown as TemplateSnapshotPayload | undefined;
  if (payload?.customizerTemplate?.config) return readTemplateConfig(JSON.stringify(payload.customizerTemplate.config));
  return readTemplateConfig(design.template.config);
}

export interface OrderManifest {
  manifestVersion: number;
  templateSnapshotId: string;
  templateSnapshotSha256: string;
  documentSha256: string;
  uploads: { id: string; sha256: string; storageKey: string; width: number; height: number }[];
  shopifyVariantId: string | null;
  productBaseVariantId: string | null;
  rendererVersion: string;
  frozenAt: string;
}

/** Order manifest for a design line, from its snapshot, document and uploads. */
export async function buildOrderManifest(
  design: Pick<Design, "shop" | "document" | "variantId">,
  snapshot: Pick<TemplateSnapshot, "id" | "sha256" | "payload">,
  frozenAt: Date,
): Promise<OrderManifest> {
  let doc: DesignDocument = { version: 1, areas: {} };
  try {
    doc = JSON.parse(design.document) as DesignDocument;
  } catch {
    // keep empty: the manifest still pins the raw document by checksum
  }
  const ids = uploadIdsOf(doc && doc.areas ? doc : { areas: {} });
  const rows = ids.length ? await db.storedFile.findMany({ where: { shop: design.shop, kind: "upload", id: { in: ids } }, orderBy: { id: "asc" } }) : [];
  const payload = snapshot.payload as unknown as TemplateSnapshotPayload;
  const map = (payload.studio?.variantMap ?? {}) as Record<string, string>;
  return {
    manifestVersion: ORDER_MANIFEST_VERSION,
    templateSnapshotId: snapshot.id,
    templateSnapshotSha256: snapshot.sha256,
    documentSha256: sha256Hex(design.document),
    uploads: rows.map((r) => ({ id: r.id, sha256: r.sha256, storageKey: r.storageKey, width: r.width, height: r.height })),
    shopifyVariantId: design.variantId,
    productBaseVariantId: (design.variantId && map[design.variantId]) || null,
    rendererVersion: payload.renderer?.print ?? PRINT_RENDERER_VERSION,
    frozenAt: frozenAt.toISOString(),
  };
}
