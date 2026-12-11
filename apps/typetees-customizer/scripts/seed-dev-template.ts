/**
 * Development helper: enables the customizer on one product of the configured
 * development store, exactly as the admin "Products" page would (database row,
 * `$app:customizer` metafield and `customizable` tag).
 *
 * Only runs against the dev store recorded in .shopify/project.json, using the
 * app's own offline session from the local database. It never prints tokens.
 *
 *   npm run seed:dev -- --product the-complete-snowboard
 */
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { defaultTemplateConfig, toStorefrontConfig } from "../app/customizer/schema";

const API_VERSION = "2026-07";

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function devStore(): string {
  const project = JSON.parse(readFileSync(".shopify/project.json", "utf8")) as Record<string, { dev_store_url?: string }>;
  const shop = Object.values(project)[0]?.dev_store_url;
  if (!shop || !shop.endsWith(".myshopify.com")) throw new Error("No dev store configured in .shopify/project.json");
  return shop;
}

async function main() {
  const handle = arg("product");
  if (!handle) throw new Error("Pass --product <handle>");
  const shop = devStore();
  const db = new PrismaClient();
  try {
    const session = await db.session.findFirst({ where: { shop, isOnline: false } });
    if (!session) throw new Error(`No offline session for ${shop}. Open the app in the dev store admin first.`);
    if (session.expires && session.expires.getTime() < Date.now()) {
      throw new Error("The stored access token has expired. Open the app in the dev store admin to refresh it, then retry.");
    }
    const gql = async (query: string, variables: Record<string, unknown>) => {
      const res = await fetch(`https://${shop}/admin/api/${API_VERSION}/graphql.json`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": session.accessToken },
        body: JSON.stringify({ query, variables }),
      });
      const json = (await res.json()) as { data?: Record<string, unknown>; errors?: unknown };
      if (!res.ok || json.errors) throw new Error(`Admin API error ${res.status}: ${JSON.stringify(json.errors ?? json)}`);
      return json.data!;
    };

    const data = (await gql(
      `query($handle: String!) { productByIdentifier(identifier: { handle: $handle }) { id title handle featuredMedia { preview { image { url } } } } }`,
      { handle },
    )) as { productByIdentifier: { id: string; title: string; handle: string; featuredMedia?: { preview?: { image?: { url: string } } } } | null };
    const product = data.productByIdentifier;
    if (!product) throw new Error(`No product with handle ${handle}`);

    const config = defaultTemplateConfig();
    const photo = product.featuredMedia?.preview?.image?.url;
    if (photo) config.areas[0].mockupUrl = photo;

    await db.customizerTemplate.upsert({
      where: { shop_productId: { shop, productId: product.id } },
      create: { shop, productId: product.id, productTitle: product.title, productHandle: product.handle, enabled: true, config: JSON.stringify(config) },
      update: { productTitle: product.title, productHandle: product.handle, enabled: true, config: JSON.stringify(config) },
    });

    const result = (await gql(
      `mutation($metafields: [MetafieldsSetInput!]!, $id: ID!) {
        metafieldsSet(metafields: $metafields) { userErrors { field message } }
        tagsAdd(id: $id, tags: ["customizable"]) { userErrors { field message } }
      }`,
      {
        id: product.id,
        metafields: [{ ownerId: product.id, namespace: "$app", key: "customizer", type: "json", value: JSON.stringify(toStorefrontConfig(config)) }],
      },
    )) as Record<string, { userErrors: { message: string }[] }>;
    const errors = [...result.metafieldsSet.userErrors, ...result.tagsAdd.userErrors];
    if (errors.length) throw new Error(errors.map((e) => e.message).join("; "));
    console.log(`Customizer enabled on "${product.title}" (${product.handle}) in ${shop}.`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
