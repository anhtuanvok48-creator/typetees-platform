// Storefront-facing design operations, shared by the proxy routes.
import type { Design } from "@prisma/client";
import { parseDesign, uploadIdsOf } from "../customizer/schema";
import { getTemplateByProduct } from "../models/templates.server";
import { getDesign, canAccessDesign, readDocument, saveDesign, DesignLockedError } from "../models/designs.server";
import { uploadInfoMap } from "../models/files.server";
import db from "../db.server";
import { HttpError } from "./http.server";
import { signedFileUrl } from "./signing.server";
import { toProductGid, toVariantGid, type ProxyContext } from "./proxy.server";

export function cartProperties(design: Pick<Design, "id" | "summary">) {
  return { Design: design.summary, _design_id: design.id };
}

export async function saveDesignFromStorefront(ctx: ProxyContext, body: Record<string, unknown>) {
  const productId = toProductGid(body.productId);
  if (!productId) throw new HttpError(422, "Unknown product.", { errors: { productId: "Unknown product." } });
  const template = await getTemplateByProduct(ctx.shop, productId);
  if (!template) throw new HttpError(404, "This product isn't customizable.");

  const designInput = body.design;
  const ids = designInput && typeof designInput === "object" ? uploadIdsOf(designInput as { areas: Record<string, unknown> }) : [];
  const uploads = await uploadInfoMap(ctx.shop, ids);
  const parsed = parseDesign(template.config, designInput, { uploads });
  if (!parsed.ok) throw new HttpError(422, "Fix the highlighted issues.", { errors: parsed.errors });

  const existing =
    typeof body.designId === "string" && body.designId
      ? { id: body.designId, token: typeof body.token === "string" ? body.token : null }
      : null;
  try {
    const design = await saveDesign({
      shop: ctx.shop,
      templateId: template.id,
      template: template.config,
      productId,
      variantId: toVariantGid(body.variantId),
      document: parsed.value,
      customerId: ctx.customerId,
      existing,
    });
    return {
      designId: design.id,
      token: design.accessToken,
      summary: design.summary,
      properties: cartProperties(design),
    };
  } catch (err) {
    if (err instanceof DesignLockedError) throw new HttpError(409, err.message, { error: "locked", message: err.message });
    throw err;
  }
}

export async function loadDesignForStorefront(ctx: ProxyContext, id: string, token: string | null) {
  const design = await getDesign(ctx.shop, id);
  if (!design || !canAccessDesign(design, { token, customerId: ctx.customerId })) {
    throw new HttpError(404, "Design not found.");
  }
  const document = readDocument(design);
  const files = await db.storedFile.findMany({
    where: { shop: ctx.shop, kind: "upload", id: { in: uploadIdsOf(document) } },
  });
  return {
    id: design.id,
    // The token lets the browser keep editing; only returned to someone who already has access.
    token: design.accessToken,
    productId: design.productId,
    variantId: design.variantId,
    status: design.status,
    summary: design.summary,
    editable: design.status === "draft",
    document,
    uploads: Object.fromEntries(
      files.map((f) => [f.id, { url: signedFileUrl(f.id, 60 * 60 * 6), width: f.width, height: f.height }]),
    ),
  };
}
