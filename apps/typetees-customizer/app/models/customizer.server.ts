import type { CustomizerTemplate } from "@prisma/client";
import db from "../db.server";
import {
  decodeList,
  toMetafieldValue,
  type DesignInput,
  type TemplateConfig,
} from "../customizer/config";

export type TemplateRecord = TemplateConfig & {
  id: string;
  shop: string;
  productId: string;
  productTitle: string;
  updatedAt: Date;
};

export function toTemplateRecord(row: CustomizerTemplate): TemplateRecord {
  return {
    id: row.id,
    shop: row.shop,
    productId: row.productId,
    productTitle: row.productTitle,
    enabled: row.enabled,
    printAreas: decodeList(row.printAreas),
    fonts: decodeList(row.fonts),
    colors: decodeList(row.colors),
    maxTextLength: row.maxTextLength,
    updatedAt: row.updatedAt,
  };
}

export async function listTemplates(shop: string) {
  const rows = await db.customizerTemplate.findMany({
    where: { shop },
    orderBy: { productTitle: "asc" },
  });
  return rows.map(toTemplateRecord);
}

export async function getTemplate(shop: string, id: string) {
  const row = await db.customizerTemplate.findFirst({ where: { shop, id } });
  return row ? toTemplateRecord(row) : null;
}

export async function getTemplateByProduct(shop: string, productId: string) {
  const row = await db.customizerTemplate.findUnique({
    where: { shop_productId: { shop, productId } },
  });
  return row ? toTemplateRecord(row) : null;
}

export async function upsertTemplate(
  shop: string,
  product: { id: string; title: string },
  config: TemplateConfig,
) {
  const data = {
    productTitle: product.title,
    enabled: config.enabled,
    printAreas: JSON.stringify(config.printAreas),
    fonts: JSON.stringify(config.fonts),
    colors: JSON.stringify(config.colors),
    maxTextLength: config.maxTextLength,
  };
  const row = await db.customizerTemplate.upsert({
    where: { shop_productId: { shop, productId: product.id } },
    create: { shop, productId: product.id, ...data },
    update: data,
  });
  return toTemplateRecord(row);
}

export async function deleteTemplate(shop: string, id: string) {
  const { count } = await db.customizerTemplate.deleteMany({ where: { shop, id } });
  return count > 0;
}

export async function createDesign(
  shop: string,
  templateId: string,
  design: DesignInput,
  variantId?: string | null,
) {
  return db.design.create({
    data: { shop, templateId, variantId: variantId ?? null, ...design },
  });
}

/** Removes everything the app stored for a shop (used on uninstall / shop redact). */
export async function deleteShopData(shop: string) {
  await db.design.deleteMany({ where: { shop } });
  await db.customizerTemplate.deleteMany({ where: { shop } });
}

type AdminGraphql = (
  query: string,
  options?: { variables?: Record<string, unknown> },
) => Promise<Response>;

/**
 * Writes the template to the product's app-owned `$app:customizer` metafield,
 * which the theme app extension block reads in Liquid.
 */
export async function syncTemplateMetafield(
  graphql: AdminGraphql,
  productId: string,
  config: TemplateConfig,
) {
  const response = await graphql(
    `#graphql
    mutation customizerMetafieldSet($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields { id }
        userErrors { field message }
      }
    }`,
    {
      variables: {
        metafields: [
          {
            ownerId: productId,
            namespace: "$app",
            key: "customizer",
            type: "json",
            value: toMetafieldValue(config),
          },
        ],
      },
    },
  );
  const json = (await response.json()) as {
    data?: { metafieldsSet?: { userErrors: { field: string[]; message: string }[] } };
    errors?: unknown;
  };
  const userErrors = json.data?.metafieldsSet?.userErrors ?? [];
  if (json.errors || userErrors.length > 0) {
    const message = userErrors.map((e) => e.message).join("; ") || "metafieldsSet failed";
    throw new Error(`Could not save customizer settings to Shopify: ${message}`);
  }
}

/** Removes the metafield so the theme block hides itself. */
export async function clearTemplateMetafield(graphql: AdminGraphql, productId: string) {
  const response = await graphql(
    `#graphql
    mutation customizerMetafieldDelete($metafields: [MetafieldIdentifierInput!]!) {
      metafieldsDelete(metafields: $metafields) {
        userErrors { field message }
      }
    }`,
    { variables: { metafields: [{ ownerId: productId, namespace: "$app", key: "customizer" }] } },
  );
  const json = (await response.json()) as {
    data?: { metafieldsDelete?: { userErrors: { message: string }[] } };
  };
  const userErrors = json.data?.metafieldsDelete?.userErrors ?? [];
  if (userErrors.length > 0) {
    throw new Error(`Could not remove customizer settings: ${userErrors[0].message}`);
  }
}
