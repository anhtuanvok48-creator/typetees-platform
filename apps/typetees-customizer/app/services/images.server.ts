// Validates and normalizes customer image uploads. Every image is decoded and
// re-encoded, which strips metadata (EXIF/GPS) and rejects anything that is
// not really a PNG/JPEG/WebP, whatever its name or declared type.

import { createHash } from "node:crypto";
import sharp, { type Metadata } from "sharp";

export const MAX_PIXELS = 12_000 * 12_000;
export const MAX_SIDE = 12_000;

export class ImageError extends Error {
  constructor(message: string, readonly status = 422) {
    super(message);
  }
}

export interface NormalizedImage {
  bytes: Buffer;
  mimeType: "image/png" | "image/jpeg";
  width: number;
  height: number;
  sha256: string;
}

export async function normalizeUpload(input: Buffer, maxBytes: number): Promise<NormalizedImage> {
  if (input.length === 0) throw new ImageError("The file is empty.");
  if (input.length > maxBytes) {
    throw new ImageError(`The file is larger than ${Math.round(maxBytes / 1_000_000)} MB.`, 413);
  }

  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: MAX_PIXELS }).metadata();
  } catch {
    throw new ImageError("Upload a PNG, JPEG or WebP image.");
  }
  if (!meta.format || !["png", "jpeg", "webp"].includes(meta.format)) {
    throw new ImageError("Upload a PNG, JPEG or WebP image.");
  }
  if (!meta.width || !meta.height || meta.width > MAX_SIDE || meta.height > MAX_SIDE) {
    throw new ImageError(`Images can be at most ${MAX_SIDE}px on each side.`);
  }
  if ((meta.pages ?? 1) > 1) throw new ImageError("Animated images aren't supported.");

  // JPEG without transparency stays JPEG; everything else becomes PNG to keep alpha.
  const keepJpeg = meta.format === "jpeg";
  let pipeline = sharp(input, { limitInputPixels: MAX_PIXELS }).rotate();
  pipeline = keepJpeg ? pipeline.jpeg({ quality: 92, mozjpeg: true }) : pipeline.png({ compressionLevel: 9 });
  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });

  return {
    bytes: data,
    mimeType: keepJpeg ? "image/jpeg" : "image/png",
    width: info.width,
    height: info.height,
    sha256: createHash("sha256").update(data).digest("hex"),
  };
}
