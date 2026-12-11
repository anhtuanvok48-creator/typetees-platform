import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createTestDb } from "../test/test-db";

const holder = vi.hoisted(() => ({ client: null as unknown as PrismaClient }));
vi.mock("../db.server", () => ({
  get default() {
    return holder.client;
  },
}));

import {
  clearTemplateMetafield,
  createDesign,
  deleteShopData,
  deleteTemplate,
  getTemplate,
  getTemplateByProduct,
  listTemplates,
  syncTemplateMetafield,
  upsertTemplate,
} from "./customizer.server";

let cleanup: () => Promise<void>;
beforeAll(async () => {
  const db = await createTestDb();
  holder.client = db.client;
  cleanup = db.cleanup;
});
afterAll(() => cleanup());
beforeEach(async () => {
  await holder.client.design.deleteMany();
  await holder.client.customizerTemplate.deleteMany();
});

const SHOP = "demo.myshopify.com";
const OTHER = "other.myshopify.com";
const product = { id: "gid://shopify/Product/1", title: "Classic Tee" };
const config = {
  enabled: true,
  printAreas: ["Front"],
  fonts: ["Inter"],
  colors: ["#000000"],
  maxTextLength: 20,
};

describe("template persistence", () => {
  it("creates then updates a template for the same product", async () => {
    const created = await upsertTemplate(SHOP, product, config);
    expect(created).toMatchObject({ shop: SHOP, productId: product.id, ...config });

    const updated = await upsertTemplate(SHOP, { ...product, title: "Classic Tee v2" }, {
      ...config,
      fonts: ["Inter", "Pacifico"],
    });
    expect(updated.id).toBe(created.id);
    expect(updated.fonts).toEqual(["Inter", "Pacifico"]);
    expect(updated.productTitle).toBe("Classic Tee v2");
    expect(await listTemplates(SHOP)).toHaveLength(1);
  });

  it("keeps shops isolated", async () => {
    const mine = await upsertTemplate(SHOP, product, config);
    await upsertTemplate(OTHER, product, config);

    expect(await listTemplates(SHOP)).toHaveLength(1);
    expect(await getTemplate(OTHER, mine.id)).toBeNull();
    expect(await deleteTemplate(OTHER, mine.id)).toBe(false);
    expect(await getTemplate(SHOP, mine.id)).not.toBeNull();
  });

  it("looks up by product and deletes", async () => {
    const t = await upsertTemplate(SHOP, product, config);
    expect((await getTemplateByProduct(SHOP, product.id))?.id).toBe(t.id);
    expect(await deleteTemplate(SHOP, t.id)).toBe(true);
    expect(await getTemplateByProduct(SHOP, product.id)).toBeNull();
  });

  it("cascades designs when a template is deleted, and wipes shop data", async () => {
    const t = await upsertTemplate(SHOP, product, config);
    await createDesign(SHOP, t.id, { text: "Hi", font: "Inter", color: "#000000", printArea: "Front" });
    await deleteTemplate(SHOP, t.id);
    expect(await holder.client.design.count()).toBe(0);

    const t2 = await upsertTemplate(SHOP, product, config);
    await createDesign(SHOP, t2.id, { text: "Hi", font: "Inter", color: "#000000", printArea: "Front" }, "gid://shopify/ProductVariant/9");
    await upsertTemplate(OTHER, product, config);
    await deleteShopData(SHOP);
    expect(await holder.client.customizerTemplate.count()).toBe(1);
    expect(await holder.client.design.count()).toBe(0);
  });
});

const gqlResponse = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body)));

describe("metafield sync", () => {
  it("sends metafieldsSet with the $app namespace and JSON config", async () => {
    const graphql = vi.fn(() => gqlResponse({ data: { metafieldsSet: { userErrors: [] } } }));
    await syncTemplateMetafield(graphql, product.id, config);

    const [, options] = graphql.mock.calls[0] as unknown as [string, { variables: { metafields: Record<string, string>[] } }];
    const mf = options.variables.metafields[0];
    expect(mf).toMatchObject({ ownerId: product.id, namespace: "$app", key: "customizer", type: "json" });
    expect(JSON.parse(mf.value)).toEqual(config);
  });

  it("throws on user errors", async () => {
    const graphql = vi.fn(() =>
      gqlResponse({ data: { metafieldsSet: { userErrors: [{ field: ["value"], message: "Bad" }] } } }),
    );
    await expect(syncTemplateMetafield(graphql, product.id, config)).rejects.toThrow("Bad");
  });

  it("clears the metafield", async () => {
    const graphql = vi.fn(() => gqlResponse({ data: { metafieldsDelete: { userErrors: [] } } }));
    await clearTemplateMetafield(graphql, product.id);
    expect(graphql).toHaveBeenCalledOnce();
  });
});
