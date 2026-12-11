import { readFileSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";

// Shared by the dev scripts: they only ever talk to the development store
// recorded in .shopify/project.json, with the app's own offline session.
export const API_VERSION = "2026-07";

export function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

export function devStore(): string {
  const project = JSON.parse(readFileSync(".shopify/project.json", "utf8")) as Record<string, { dev_store_url?: string }>;
  const shop = Object.values(project)[0]?.dev_store_url;
  if (!shop || !shop.endsWith(".myshopify.com")) throw new Error("No dev store configured in .shopify/project.json");
  return shop;
}

export type Gql = (query: string, variables?: Record<string, unknown>) => Promise<Record<string, unknown>>;

export async function devAdmin(db: PrismaClient): Promise<{ shop: string; gql: Gql }> {
  const shop = devStore();
  const session = await db.session.findFirst({ where: { shop, isOnline: false } });
  if (!session) throw new Error(`No offline session for ${shop}. Open the app in the dev store admin first.`);
  if (session.expires && session.expires.getTime() < Date.now()) {
    throw new Error("The stored access token has expired. Open the app in the dev store admin (or send any app proxy request) to refresh it, then retry.");
  }
  const gql: Gql = async (query, variables = {}) => {
    const res = await fetch(`https://${shop}/admin/api/${API_VERSION}/graphql.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": session.accessToken },
      body: JSON.stringify({ query, variables }),
    });
    const json = (await res.json()) as { data?: Record<string, unknown>; errors?: unknown };
    if (!res.ok || json.errors) throw new Error(`Admin API error ${res.status}: ${JSON.stringify(json.errors ?? json)}`);
    return json.data!;
  };
  return { shop, gql };
}
