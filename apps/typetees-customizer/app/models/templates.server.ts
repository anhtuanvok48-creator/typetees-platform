import type { CustomizerTemplate } from "@prisma/client";
import db from "../db.server";
import { readTemplateConfig, toStorefrontConfig, type TemplateConfig } from "../customizer/schema";

export type AdminGraphql = (
  query: string,
  options?: { variables?: Record<string, unknown> },
) => Promise<Response>;

export interface TemplateRecord {
  id: string;
  shop: string;
  productId: string;
  productTitle: string;
  productHandle: string;
  config: TemplateConfig;
  updatedAt: Date;
}

export function toTemplateRecord(row: CustomizerTemplate): TemplateRecord {
  const config = readTemplateConfig(row.config);
  return {
    id: row.id,
    shop: row.shop,
    productId: row.productId,
    productTitle: row.productTitle,
    productHandle: row.productHandle,
    config: { ...config, enabled: row.enabled && config.enabled },
    updatedAt: row.updatedAt,
  };
}

export async function listTemplates(shop: string) {
  const rows = await db.customizerTemplate.findMany({ where: { shop }, orderBy: { productTitle: "asc" } });
  return rows.map(toTemplateRecord);
}

export async function getTemplate(shop: string, id: string) {
  const row = await db.customizerTemplate.findFirst({ where: { shop, id } });
  return row ? toTemplateRecord(row) : null;
}

export async function getTemplateByProduct(shop: string, productId: string) {
  const row = await db.customizerTemplate.findUnique({ where: { shop_productId: { shop, productId } } });
  return row ? toTemplateRecord(row) : null;
}

export async function upsertTemplate(
  shop: string,
  product: { id: string; title: string; handle?: string },
  config: TemplateConfig,
) {
  const data = {
    productTitle: product.title,
    ...(product.handle !== undefined ? { productHandle: product.handle } : {}),
    enabled: config.enabled,
    config: JSON.stringify(config),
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

type GraphqlJson = { data?: Record<string, { userErrors?: { message: string }[] } | null>; errors?: unknown };

async function gql(graphql: AdminGraphql, query: string, variables: Record<string, unknown>, root: string) {
  const response = await graphql(query, { variables });
  const json = (await response.json()) as GraphqlJson;
  const userErrors = json.data?.[root]?.userErrors ?? [];
  if (json.errors || userErrors.length) {
    const message = userErrors.map((e) => e.message).join("; ") || JSON.stringify(json.errors);
    throw new Error(`Shopify rejected ${root}: ${message}`);
  }
  return json;
}

/** Mirrors the template to the product's app-owned `$app:customizer` metafield for the theme block. */
export async function syncTemplateMetafield(graphql: AdminGraphql, productId: string, config: TemplateConfig) {
  await gql(
    graphql,
    `#graphql
    mutation customizerMetafieldSet($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields { id }
        userErrors { field message }
      }
    }`,
    {
      metafields: [
        {
          ownerId: productId,
          namespace: "$app",
          key: "customizer",
          type: "json",
          value: JSON.stringify(toStorefrontConfig(config)),
        },
      ],
    },
    "metafieldsSet",
  );
}

export async function clearTemplateMetafield(graphql: AdminGraphql, productId: string) {
  await gql(
    graphql,
    `#graphql
    mutation customizerMetafieldDelete($metafields: [MetafieldIdentifierInput!]!) {
      metafieldsDelete(metafields: $metafields) {
        userErrors { field message }
      }
    }`,
    { metafields: [{ ownerId: productId, namespace: "$app", key: "customizer" }] },
    "metafieldsDelete",
  );
}

/** Product tag the storefront theme uses to show a "Customizable" badge on product cards. */
export const CUSTOMIZABLE_TAG = "customizable";

/**
 * Adds or removes the `customizable` product tag so themes (which can't read
 * app-owned metafields outside app extensions) can badge customizable products.
 */
export async function syncCustomizableTag(graphql: AdminGraphql, productId: string, enabled: boolean) {
  const root = enabled ? "tagsAdd" : "tagsRemove";
  await gql(
    graphql,
    `#graphql
    mutation customizerTag($id: ID!, $tags: [String!]!) {
      ${root}(id: $id, tags: $tags) {
        userErrors { field message }
      }
    }`,
    { id: productId, tags: [CUSTOMIZABLE_TAG] },
    root,
  );
}
