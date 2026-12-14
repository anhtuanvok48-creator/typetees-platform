/**
 * Milestone 6, Phase 8: READ-ONLY readiness check for adopting the Daily Mood
 * Club Mug on the development store.
 *
 *   npm run studio:mug-readiness -- [--out <file.json>]
 *
 * - Dev store only: devAdmin() reads .shopify/project.json, and this script
 *   refuses any shop other than typetees-development.myshopify.com.
 * - No Shopify mutation: the GraphQL client below throws on any `mutation`.
 * - No database write: it calls validateSelection(), which only reads, and
 *   never prepareApplication() / confirmApplication().
 * - Black and Navy only (White's supplier code is unverified); prices are read
 *   as they are, with no currency conversion.
 * - Never prints the access token.
 */
import { writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { arg, devAdmin } from "../dev-admin";
import { isMutation, type StudioGql } from "../../app/studio/shopify/admin.server";
import { productFingerprint, readProduct } from "../../app/studio/shopify/product.server";
import { validateSelection, type Selection } from "../../app/models/studio-applications.server";

const DEV = "typetees-development.myshopify.com";
const MUG_ID = "gid://shopify/Product/15626739679604";

async function main() {
  const db = new PrismaClient();
  const { shop, gql: raw } = await devAdmin(db);
  if (shop !== DEV) throw new Error(`Refusing: ${shop} is not the dev store`);
  const reads: string[] = [];
  const gql: StudioGql = async <T,>(query: string, variables: Record<string, unknown> = {}) => {
    if (isMutation(query)) throw new Error("Refusing: this script never sends mutations");
    reads.push(/query\s+(\w+)/.exec(query)?.[1] ?? "anonymous");
    return (await raw(query, variables)) as T;
  };

  const version = await db.artworkVersion.findFirst({
    where: { artwork: { shop }, status: "approved", lockedAt: { not: null }, productBase: { category: "mug" } },
    include: { artwork: true, productBase: { include: { variants: true } } },
    orderBy: { version: "desc" },
  });
  const template = version ? await db.mockupTemplate.findFirst({ where: { shop, productBaseId: version.productBaseId, status: "active" }, include: { views: { orderBy: { sortOrder: "asc" } } } }) : null;
  const sel: Selection | null =
    version && template
      ? { mode: "adopted", artworkVersionId: version.id, mockupTemplateId: template.id, viewKeys: template.views.filter((v) => v.usedForGallery).map((v) => v.key), variantKeys: ["black", "navy"], sample: {}, productId: MUG_ID }
      : null;

  const product = await readProduct(gql, MUG_ID);
  const tpl = await db.customizerTemplate.findUnique({ where: { shop_productId: { shop, productId: MUG_ID } }, include: { _count: { select: { designs: true } } } });
  const validation = sel ? await validateSelection(shop, sel, gql) : null;
  const designsByStatus = tpl ? await db.design.groupBy({ by: ["status"], where: { templateId: tpl.id }, _count: true }) : [];

  const out = {
    checkedAt: new Date().toISOString(),
    shop,
    productId: MUG_ID,
    readsOnly: [...new Set(reads)],
    artworkVersion: version ? { id: version.id, artwork: version.artwork.title, version: version.version, base: `${version.productBase.key} v${version.productBase.version}`, variants: version.productBase.variants.map((v) => ({ key: v.key, code: v.supplierVariantCode, enabled: v.enabled })) } : null,
    mockupTemplate: template ? { id: template.id, name: template.name, views: template.views.map((v) => v.key) } : null,
    selection: sel,
    product: product
      ? {
          title: product.title,
          handle: product.handle,
          status: product.status,
          updatedAt: product.updatedAt,
          options: product.options,
          variants: product.variants.map((v) => ({ id: v.id, title: v.title, sku: v.sku, price: v.price, options: v.selectedOptions })),
          media: product.media.map((m) => ({ id: m.id, alt: m.alt, status: m.status })),
          metafields: product.metafields.map((m) => `${m.namespace}.${m.key} (${m.type})`),
          appMetafields: { customizer: Boolean(product.appMetafields.customizer), studio: product.appMetafields.studio, fulfillment: product.appMetafields.fulfillment ? JSON.parse(product.appMetafields.fulfillment) : null },
          fingerprint: productFingerprint(product),
        }
      : null,
    customizerTemplate: tpl ? { id: tpl.id, enabled: tpl.enabled, artworkVersionId: tpl.artworkVersionId, designs: tpl._count.designs, designsByStatus } : null,
    validation: validation ? { errors: validation.errors, warnings: validation.warnings, orders: validation.orders, variantMatches: validation.variants.map((v) => ({ key: v.key, option: v.optionValue, sku: v.sku, variantGid: v.existing?.id, price: v.existing?.price })), mockups: validation.mockups.length } : null,
    ready: Boolean(validation && validation.errors.length === 0),
  };
  const json = JSON.stringify(out, null, 2);
  const file = arg("out");
  if (file) writeFileSync(file, json);
  console.log(json);
  await db.$disconnect();
}

main().catch((err) => {
  console.error(String(err?.message ?? err).slice(0, 800));
  process.exit(1);
});
