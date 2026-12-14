import { randomBytes } from "node:crypto";
import type { StoredFile } from "@prisma/client";
import db from "../db.server";
import { storage } from "../services/storage.server";
import type { UploadInfo } from "../customizer/schema";

export type FileKind =
  | "upload"
  | "preview"
  | "print_png"
  | "print_pdf"
  | "mockup"
  // Typetees Studio. Never attached to a design and never touched by the
  // upload/draft cleanups (those only select kind "upload" or a designId).
  | "studio_artwork"
  | "studio_mockup_asset"
  | "studio_mockup_render"
  | "studio_production_template"
  // Milestone 6: private backups of an adopted Shopify product (JSON) and of
  // its original images. Never public, never printed.
  | "studio_shopify_backup"
  | "studio_shopify_backup_image";

export const STUDIO_FILE_KINDS = [
  "studio_artwork",
  "studio_mockup_asset",
  "studio_mockup_render",
  "studio_production_template",
  "studio_shopify_backup",
  "studio_shopify_backup_image",
] as const;
export type StudioFileKind = (typeof STUDIO_FILE_KINDS)[number];

const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "application/pdf": "pdf",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/json": "json",
  "application/octet-stream": "bin",
};

/** Storage path: {shop}/{kind}/{yyyy-mm}/{random}.{ext}. Not derived from user input. */
function storageKey(shop: string, kind: FileKind, mimeType: string) {
  const shopPart = shop.toLowerCase().replace(/[^a-z0-9.-]/g, "-");
  const month = new Date().toISOString().slice(0, 7);
  return `${shopPart}/${kind}/${month}/${randomBytes(16).toString("hex")}.${EXT[mimeType] ?? "bin"}`;
}

export async function storeFile(input: {
  shop: string;
  kind: FileKind;
  bytes: Buffer;
  mimeType: string;
  sha256: string;
  width?: number;
  height?: number;
  designId?: string | null;
  area?: string | null;
}) {
  const key = storageKey(input.shop, input.kind, input.mimeType);
  await storage().put(key, input.bytes, input.mimeType);
  try {
    return await db.storedFile.create({
      data: {
        shop: input.shop,
        kind: input.kind,
        storageKey: key,
        mimeType: input.mimeType,
        bytes: input.bytes.length,
        width: input.width ?? 0,
        height: input.height ?? 0,
        sha256: input.sha256,
        designId: input.designId ?? null,
        area: input.area ?? null,
      },
    });
  } catch (err) {
    await storage().delete(key).catch(() => {});
    throw err;
  }
}

/**
 * Stores a Studio asset once per shop, kind and checksum: the same bytes
 * (a mask shared by two template versions, a re-rendered identical mockup)
 * reuse the existing row and R2 object.
 */
export async function storeStudioFile(input: {
  shop: string;
  kind: StudioFileKind;
  bytes: Buffer;
  mimeType: string;
  sha256: string;
  width?: number;
  height?: number;
}) {
  const existing = await db.storedFile.findFirst({
    where: { shop: input.shop, kind: input.kind, sha256: input.sha256, bytes: input.bytes.length, designId: null },
    orderBy: { createdAt: "asc" },
  });
  if (existing) return { file: existing, reused: true };
  return { file: await storeFile({ ...input, designId: null }), reused: false };
}

export async function getFile(shop: string, id: string) {
  return db.storedFile.findFirst({ where: { shop, id } });
}

export async function getFileById(id: string) {
  return db.storedFile.findUnique({ where: { id } });
}

export async function readFileBytes(file: Pick<StoredFile, "storageKey">) {
  return storage().get(file.storageKey);
}

/** Uploads of this shop by id, for design validation. Other shops' files never match. */
export async function uploadInfoMap(shop: string, ids: string[]): Promise<Map<string, UploadInfo>> {
  if (!ids.length) return new Map();
  const rows = await db.storedFile.findMany({ where: { shop, kind: "upload", id: { in: ids } } });
  return new Map(rows.map((r) => [r.id, { id: r.id, width: r.width, height: r.height }]));
}

export async function deleteFiles(where: { shop: string; designId?: string; kind?: FileKind; area?: string }) {
  const rows = await db.storedFile.findMany({ where });
  for (const row of rows) await storage().delete(row.storageKey);
  await db.storedFile.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
  return rows.length;
}

export async function deleteAllShopFiles(shop: string) {
  return deleteFiles({ shop });
}

/** Attaches uploads used by a design to it, so they share its lifecycle. */
export async function attachUploads(shop: string, designId: string, uploadIds: string[]) {
  if (!uploadIds.length) return;
  await db.storedFile.updateMany({
    where: { shop, kind: "upload", id: { in: uploadIds }, designId: null },
    data: { designId },
  });
}

/** Uploads never used in a design, older than the cutoff. */
export async function deleteOrphanUploads(olderThan: Date) {
  const rows = await db.storedFile.findMany({
    where: { kind: "upload", designId: null, createdAt: { lt: olderThan } },
    take: 500,
  });
  for (const row of rows) await storage().delete(row.storageKey);
  await db.storedFile.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
  return rows.length;
}

/**
 * Retention: removes draft designs (never ordered) not touched since the cutoff,
 * with their files. An upload another design still uses is handed to that
 * design instead of being deleted.
 */
export async function deleteStaleDrafts(olderThan: Date, take = 200) {
  const drafts = await db.design.findMany({
    where: { status: "draft", orderId: null, updatedAt: { lt: olderThan } },
    select: { id: true, shop: true },
    take,
  });
  for (const draft of drafts) {
    const uploads = await db.storedFile.findMany({ where: { designId: draft.id, kind: "upload" }, select: { id: true } });
    for (const upload of uploads) {
      const user = await db.design.findFirst({
        where: { shop: draft.shop, id: { not: draft.id }, document: { contains: upload.id } },
        select: { id: true },
      });
      if (user) await db.storedFile.update({ where: { id: upload.id }, data: { designId: user.id } });
    }
    await deleteFiles({ shop: draft.shop, designId: draft.id });
    await db.design.delete({ where: { id: draft.id } });
  }
  return drafts.length;
}
