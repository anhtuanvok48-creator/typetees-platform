import type { ActionFunctionArgs } from "react-router";
import { getTemplateByProduct } from "../models/templates.server";
import { storeFile } from "../models/files.server";
import { handleErrors, HttpError, json } from "../services/http.server";
import { ImageError, normalizeUpload } from "../services/images.server";
import { log } from "../services/logger.server";
import { requireProxy, toProductGid } from "../services/proxy.server";
import { signedFileUrl } from "../services/signing.server";

// Storefront: POST /apps/typetees/uploads (multipart: file, productId)
// The image is decoded and re-encoded before it's stored; see images.server.ts.

const HARD_LIMIT_BYTES = 26 * 1024 * 1024;

export const loader = () => json({ error: "Method not allowed" }, 405);

export const action = ({ request }: ActionFunctionArgs) =>
  handleErrors(async () => {
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    const ctx = await requireProxy(request, { name: "upload", max: 20, windowMs: 10 * 60_000 });

    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > HARD_LIMIT_BYTES) throw new HttpError(413, "The file is too large.");

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new HttpError(400, "Send the image as multipart form data.");
    }
    const productId = toProductGid(form.get("productId"));
    const template = productId ? await getTemplateByProduct(ctx.shop, productId) : null;
    if (!template || !template.config.enabled) throw new HttpError(404, "This product isn't customizable.");
    if (!template.config.images.enabled) throw new HttpError(403, "Images aren't allowed on this product.");

    const file = form.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Choose an image to upload.");
    const maxBytes = Math.round(template.config.images.maxFileMb * 1024 * 1024);

    try {
      const image = await normalizeUpload(Buffer.from(await file.arrayBuffer()), maxBytes);
      const stored = await storeFile({
        shop: ctx.shop,
        kind: "upload",
        bytes: image.bytes,
        mimeType: image.mimeType,
        sha256: image.sha256,
        width: image.width,
        height: image.height,
      });
      log.info("upload.stored", { shop: ctx.shop, fileId: stored.id, bytes: stored.bytes });
      return json(
        { uploadId: stored.id, width: image.width, height: image.height, url: signedFileUrl(stored.id, 60 * 60 * 6) },
        201,
      );
    } catch (err) {
      if (err instanceof ImageError) throw new HttpError(err.status, err.message);
      throw err;
    }
  });
