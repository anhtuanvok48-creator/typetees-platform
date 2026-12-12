// Background job: render print files for a design, store them, and record
// them on the Shopify order.

import { createHash } from "node:crypto";
import sharp from "sharp";
import db from "../db.server";
import { uploadIdsOf } from "../customizer/schema";
import { readDocument } from "../models/designs.server";
import { printConfigFor } from "../models/snapshots.server";
import { deleteFiles, readFileBytes, storeFile } from "../models/files.server";
import { renderDesignFiles, type UploadBytes } from "./print.server";
import { log } from "./logger.server";

const MOCKUP_HOSTS = /(^|\.)(cdn\.shopify\.com|shopifycdn\.net|shopify\.com)$/i;
const MAX_MOCKUP_BYTES = 15 * 1024 * 1024;

/** Downloads a merchant mockup photo. Only Shopify CDN hosts (prevents SSRF). */
export async function fetchMockup(url: string, fetchImpl: typeof fetch = fetch): Promise<UploadBytes | null> {
  let parsed: URL;
  try {
    parsed = new URL(url.startsWith("//") ? `https:${url}` : url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || !MOCKUP_HOSTS.test(parsed.hostname)) return null;
  const res = await fetchImpl(parsed, { signal: AbortSignal.timeout(15_000), redirect: "error" });
  if (!res.ok) throw new Error(`Mockup download failed: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_MOCKUP_BYTES) throw new Error("Mockup image is too large");
  const { data, info } = await sharp(buf).rotate().resize({ width: 1600, withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true });
  return { bytes: data, mimeType: "image/png", width: info.width, height: info.height };
}

const MAX_ARTWORK_BYTES = 60 * 1024 * 1024;
const MAX_ARTWORK_PIXELS = 12_000 * 12_000;

/**
 * Downloads a locked artwork file at full resolution. Only Shopify CDN hosts
 * (prevents SSRF); decoded and re-encoded as PNG so only real images pass.
 */
export async function fetchArtwork(url: string, fetchImpl: typeof fetch = fetch): Promise<UploadBytes | null> {
  let parsed: URL;
  try {
    parsed = new URL(url.startsWith("//") ? `https:${url}` : url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || !MOCKUP_HOSTS.test(parsed.hostname)) return null;
  const res = await fetchImpl(parsed, { signal: AbortSignal.timeout(30_000), redirect: "error" });
  if (!res.ok) throw new Error(`Artwork download failed: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_ARTWORK_BYTES) throw new Error("Artwork image is too large");
  return normalizeArtwork(buf);
}

/** Decodes and re-encodes as PNG, so only real images within the size limit pass. */
async function normalizeArtwork(buf: Buffer): Promise<UploadBytes> {
  const { data, info } = await sharp(buf, { limitInputPixels: MAX_ARTWORK_PIXELS }).png().toBuffer({ resolveWithObject: true });
  return { bytes: data, mimeType: "image/png", width: info.width, height: info.height };
}

/**
 * Reads a Typetees Studio artwork file from private storage and checks its
 * bytes against the checksum frozen in the template, so an order can only
 * ever print the exact artwork that was approved.
 */
export async function loadStudioArtwork(shop: string, fileId: string, sha256: string): Promise<UploadBytes> {
  const row = await db.storedFile.findFirst({ where: { shop, id: fileId, kind: "studio_artwork" } });
  if (!row) throw new Error(`Studio artwork ${fileId} not found`);
  const bytes = await readFileBytes(row);
  if (!bytes) throw new Error(`Studio artwork ${fileId} is missing from storage`);
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== sha256) throw new Error(`Studio artwork ${fileId} checksum mismatch`);
  return normalizeArtwork(bytes);
}

export async function renderDesignJob(
  shop: string,
  designId: string,
  deps: { fetchImpl?: typeof fetch; afterRender?: (designId: string) => Promise<void> } = {},
) {
  const design = await db.design.findFirst({ where: { shop, id: designId }, include: { template: true, templateSnapshot: true } });
  if (!design) {
    log.warn("render.design_missing", { shop, designId });
    return { files: 0 };
  }
  // The order's frozen snapshot when there is one, so editing a template later
  // never changes an existing order's print files. Older designs: live template.
  const template = printConfigFor(design);
  const document = readDocument(design);

  const uploadRows = await db.storedFile.findMany({ where: { shop, kind: "upload", id: { in: uploadIdsOf(document) } } });
  const uploads = new Map<string, UploadBytes>();
  for (const row of uploadRows) {
    const bytes = await readFileBytes(row);
    if (!bytes) throw new Error(`Upload ${row.id} is missing from storage`);
    uploads.set(row.id, { bytes, mimeType: row.mimeType, width: row.width, height: row.height });
  }

  const mockups = new Map<string, UploadBytes>();
  for (const area of template.areas) {
    if (!document.areas[area.id]?.length || !area.mockupUrl) continue;
    try {
      const m = await fetchMockup(area.mockupUrl, deps.fetchImpl);
      if (m) mockups.set(area.id, m);
    } catch (err) {
      // A missing photo shouldn't block print files; the mockup falls back to a plain background.
      log.warn("render.mockup_failed", { shop, designId, area: area.id, err });
    }
  }

  // Locked artwork is part of the print file, so a failed download fails the
  // job (it retries) instead of producing a print file without the artwork.
  const artworks = new Map<string, UploadBytes>();
  for (const area of template.areas) {
    if (!document.areas[area.id]?.length) continue;
    if (area.artworkFileId && area.artworkSha256) {
      // Studio templates print the approved file from storage, not the preview URL.
      artworks.set(area.id, await loadStudioArtwork(shop, area.artworkFileId, area.artworkSha256));
      continue;
    }
    if (!area.artworkUrl) continue;
    const art = await fetchArtwork(area.artworkUrl, deps.fetchImpl);
    if (!art) throw new Error(`Artwork URL for ${area.id} is not on the Shopify CDN`);
    artworks.set(area.id, art);
  }

  const rendered = await renderDesignFiles({ template, areas: document.areas, uploads, mockups, artworks });

  // Replace earlier output so regenerating never leaves stale files behind.
  for (const kind of ["print_png", "print_pdf", "mockup"] as const) await deleteFiles({ shop, designId, kind });
  for (const f of rendered) {
    await storeFile({
      shop,
      kind: f.kind,
      bytes: f.bytes,
      mimeType: f.mimeType,
      sha256: f.sha256,
      width: f.width,
      height: f.height,
      designId,
      area: f.area,
    });
  }
  log.info("render.done", { shop, designId, files: rendered.length });
  if (deps.afterRender) await deps.afterRender(designId);
  return { files: rendered.length };
}
