import type { Design, Prisma } from "@prisma/client";
import { timingSafeEqual } from "node:crypto";
import db from "../db.server";
import type { DesignDocument, TemplateConfig } from "../customizer/schema";
import { readTemplateConfig, summarizeDesign, uploadIdsOf } from "../customizer/schema";
import { newAccessToken } from "../services/signing.server";
import { attachUploads } from "./files.server";
import { enqueue } from "./jobs.server";
import { buildOrderManifest, snapshotTemplate } from "./snapshots.server";

export type DesignStatus = "draft" | "ordered" | "printed" | "cancelled";

export function readDocument(design: Pick<Design, "document">): DesignDocument {
  try {
    const doc = JSON.parse(design.document) as DesignDocument;
    if (doc && typeof doc === "object" && doc.areas) return doc;
  } catch {
    // fall through
  }
  return { version: 1, areas: {} };
}

function tokensMatch(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * Who may open a design from the storefront: the holder of its access token,
 * or the logged-in customer who saved it.
 */
export function canAccessDesign(
  design: Pick<Design, "accessToken" | "customerId">,
  auth: { token?: string | null; customerId?: string | null },
) {
  if (auth.token && tokensMatch(design.accessToken, auth.token)) return true;
  return Boolean(auth.customerId && design.customerId && design.customerId === auth.customerId);
}

export class DesignLockedError extends Error {
  constructor() {
    super("This design is part of an order and can't be changed. Save a copy instead.");
  }
}

export async function saveDesign(input: {
  shop: string;
  templateId: string;
  template: TemplateConfig;
  productId: string;
  variantId: string | null;
  document: DesignDocument;
  customerId: string | null;
  /** Update this design instead of creating one (requires access). */
  existing?: { id: string; token: string | null } | null;
}) {
  const summary = summarizeDesign(input.template, input.document);
  // Snapshot of the exact config this design was validated against.
  const templateRow = await db.customizerTemplate.findFirst({ where: { shop: input.shop, id: input.templateId } });
  const snapshot = templateRow ? await snapshotTemplate(input.shop, templateRow, input.template) : null;
  const data = {
    templateId: input.templateId,
    productId: input.productId,
    variantId: input.variantId,
    document: JSON.stringify(input.document),
    summary,
    templateSnapshotId: snapshot?.id ?? null,
  };

  if (input.existing) {
    const current = await db.design.findFirst({ where: { shop: input.shop, id: input.existing.id } });
    if (current && canAccessDesign(current, { token: input.existing.token, customerId: input.customerId })) {
      if (current.status !== "draft") throw new DesignLockedError();
      const design = await db.design.update({
        where: { id: current.id },
        data: { ...data, customerId: current.customerId ?? input.customerId },
      });
      await attachUploads(input.shop, design.id, uploadIdsOf(input.document));
      return design;
    }
    // No access: fall through and save as a new design rather than leaking existence.
  }

  const design = await db.design.create({
    data: { shop: input.shop, ...data, customerId: input.customerId, accessToken: newAccessToken() },
  });
  await attachUploads(input.shop, design.id, uploadIdsOf(input.document));
  return design;
}

export async function getDesign(shop: string, id: string) {
  return db.design.findFirst({ where: { shop, id } });
}

export async function getDesignWithFiles(shop: string, id: string) {
  return db.design.findFirst({
    where: { shop, id },
    include: { files: { orderBy: { createdAt: "asc" } }, template: true },
  });
}

export async function listCustomerDesigns(shop: string, customerId: string, productId?: string) {
  return db.design.findMany({
    where: { shop, customerId, ...(productId ? { productId } : {}) },
    orderBy: { updatedAt: "desc" },
    take: 50,
  });
}

export async function listDesigns(
  shop: string,
  opts: { status?: DesignStatus; ordered?: boolean; take?: number; cursor?: string } = {},
) {
  return db.design.findMany({
    where: {
      shop,
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.ordered ? { orderId: { not: null } } : {}),
    },
    orderBy: { updatedAt: "desc" },
    take: opts.take ?? 50,
    ...(opts.cursor ? { skip: 1, cursor: { id: opts.cursor } } : {}),
    include: { files: { select: { id: true, kind: true, area: true } } },
  });
}

/**
 * Links a design to an order line. Idempotent: re-delivery of the same order
 * webhook is a no-op, and a design can't be moved to a different order.
 */
export async function linkDesignToOrder(input: {
  shop: string;
  designId: string;
  orderId: string;
  orderName: string;
  lineItemId: string;
  orderedAt: Date;
}) {
  const design = await db.design.findFirst({ where: { shop: input.shop, id: input.designId } });
  if (!design) return { linked: false as const, reason: "not_found" as const };
  if (design.orderId === input.orderId && design.lineItemId === input.lineItemId) {
    return { linked: true as const, design, copied: false }; // webhook retry
  }
  if (design.orderId) {
    // Already on another order or line ("buy again", the same design on two
    // variants): every line needs its own print job, so link a frozen copy.
    const existingCopy = await db.design.findFirst({
      where: { shop: input.shop, orderId: input.orderId, lineItemId: input.lineItemId },
    });
    if (existingCopy) return { linked: true as const, design: existingCopy, copied: true };
    const snapshot = await snapshotFor(design);
    const copy = await db.design.create({
      data: {
        shop: input.shop,
        templateId: design.templateId,
        productId: design.productId,
        variantId: design.variantId,
        document: design.document,
        summary: design.summary,
        customerId: design.customerId,
        accessToken: newAccessToken(),
        status: "ordered",
        orderId: input.orderId,
        orderName: input.orderName,
        lineItemId: input.lineItemId,
        orderedAt: input.orderedAt,
        ...(await freezeFields(design, snapshot)),
      },
    });
    return { linked: true as const, design: copy, copied: true };
  }
  const snapshot = await snapshotFor(design);
  const updated = await db.design.update({
    where: { id: design.id },
    data: {
      status: design.status === "draft" ? "ordered" : design.status,
      orderId: input.orderId,
      orderName: input.orderName,
      lineItemId: input.lineItemId,
      orderedAt: design.orderedAt ?? input.orderedAt,
      ...(await freezeFields(design, snapshot)),
    },
  });
  return { linked: true as const, design: updated, copied: false };
}

/**
 * The snapshot an order line freezes: the one the design was saved against,
 * or (designs saved before snapshots existed) the template as it is now.
 */
async function snapshotFor(design: Pick<Design, "shop" | "templateId" | "templateSnapshotId">) {
  if (design.templateSnapshotId) {
    const s = await db.templateSnapshot.findUnique({ where: { id: design.templateSnapshotId } });
    if (s) return s;
  }
  const template = await db.customizerTemplate.findFirst({ where: { shop: design.shop, id: design.templateId } });
  if (!template) return null;
  return snapshotTemplate(design.shop, template, readTemplateConfig(template.config));
}

async function freezeFields(design: Pick<Design, "shop" | "document" | "variantId">, snapshot: Awaited<ReturnType<typeof snapshotFor>>) {
  if (!snapshot) return {};
  const frozenAt = new Date();
  const manifest = await buildOrderManifest(design, snapshot, frozenAt);
  return { templateSnapshotId: snapshot.id, orderManifest: manifest as unknown as Prisma.InputJsonValue, frozenAt };
}

export async function setDesignStatus(shop: string, id: string, status: DesignStatus) {
  const { count } = await db.design.updateMany({ where: { shop, id }, data: { status } });
  if (count > 0) {
    // Keep the status shown on the Shopify order ($app:print_files) in step.
    const design = await db.design.findFirst({ where: { shop, id }, select: { orderId: true } });
    if (design?.orderId) {
      await enqueue("sync_order_metafield", shop, { orderId: design.orderId }, { dedupeKey: `metafield:${design.orderId}` });
    }
  }
  return count > 0;
}

/** Copy of a design as a new draft (used to edit a design that's already ordered). */
export async function duplicateDesign(shop: string, id: string, customerId: string | null) {
  const source = await getDesign(shop, id);
  if (!source) return null;
  const copy = await db.design.create({
    data: {
      shop,
      templateId: source.templateId,
      productId: source.productId,
      variantId: source.variantId,
      document: source.document,
      summary: source.summary,
      customerId: customerId ?? source.customerId,
      accessToken: newAccessToken(),
      // Same validated content; the next save takes a fresh snapshot.
      templateSnapshotId: source.templateSnapshotId,
    },
  });
  // Uploads stay attached to the original; the copy references them by id.
  return copy;
}

export async function deleteDesignsForShop(shop: string) {
  await db.design.deleteMany({ where: { shop } });
}

/** Customer redact: unlink the customer from their designs (designs on orders are kept for fulfilment). */
export async function anonymizeCustomer(shop: string, customerId: string) {
  const { count } = await db.design.updateMany({ where: { shop, customerId }, data: { customerId: null } });
  return count;
}

export async function designsForCustomer(shop: string, customerId: string) {
  return db.design.findMany({ where: { shop, customerId }, select: { id: true, summary: true, createdAt: true, orderName: true } });
}
