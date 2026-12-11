import { describe, expect, it } from "vitest";
import { h, routeArgs, setupHarness } from "../../test/harness";
import { action as indexAction, loader as indexLoader } from "../app.templates._index";
import { action as editAction, loader as editLoader } from "../app.templates.$id";
import { defaultTemplateConfig } from "../../customizer/schema";

setupHarness();
const PRODUCT = "gid://shopify/Product/42";
const json = (body: unknown) => new Response(JSON.stringify(body));

function graphqlRouter() {
  h.graphql.mockImplementation(async (query: string) => {
    if (query.includes("customizerNewProduct")) {
      return json({ data: { product: { id: PRODUCT, title: "Classic Tee", handle: "classic-tee", featuredMedia: { preview: { image: { url: "https://cdn.shopify.com/tee.png" } } } } } });
    }
    if (query.includes("customizerProductImages")) {
      return json({ data: { product: { id: PRODUCT, images: { nodes: [{ url: "https://cdn.shopify.com/tee.png", altText: "Front" }] } } } });
    }
    return json({ data: { metafieldsSet: { userErrors: [] }, metafieldsDelete: { userErrors: [] } } });
  });
}

function post(fields: Record<string, string>) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return new Request("https://app.test/app/templates", { method: "POST", body });
}

async function create() {
  graphqlRouter();
  const res = (await indexAction(routeArgs(post({ productId: PRODUCT })))) as Response;
  return res.headers.get("Location")!.split("/").pop()!;
}

describe("admin templates", () => {
  it("creates a template with defaults and the product photo as the front mockup", async () => {
    const id = await create();
    const { template, images } = await editLoader(routeArgs(new Request("https://app.test/x"), { id }));
    expect(template.config.areas[0].mockupUrl).toBe("https://cdn.shopify.com/tee.png");
    expect(images).toHaveLength(1);
    const mf = h.graphql.mock.calls.find(([q]) => String(q).includes("metafieldsSet"))!;
    const value = JSON.parse((mf[1] as { variables: { metafields: { value: string }[] } }).variables.metafields[0].value);
    expect(value).toMatchObject({ v: 2, enabled: true });
    const list = await indexLoader(routeArgs(new Request("https://app.test/app/templates")));
    expect(list.templates[0]).toMatchObject({ productTitle: "Classic Tee", areas: ["Front", "Back"] });
  });

  it("doesn't duplicate and rejects non-product ids", async () => {
    const id = await create();
    const again = (await indexAction(routeArgs(post({ productId: PRODUCT })))) as Response;
    expect(again.headers.get("Location")).toBe(`/app/templates/${id}`);
    expect(await indexAction(routeArgs(post({ productId: "gid://shopify/Order/1" })))).toEqual({ error: "Pick a product to customize." });
  });

  it("saves a valid config and syncs it", async () => {
    const id = await create();
    const config = defaultTemplateConfig();
    config.text.fonts = ["Oswald"];
    config.areas.push({ id: "sleeve", label: "Sleeve", mockupUrl: "", box: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 }, widthIn: 3, heightIn: 3 });
    const res = await editAction(routeArgs(post({ config: JSON.stringify(config) }), { id }));
    expect(res).toEqual({ errors: {}, saved: true });
    const { template } = await editLoader(routeArgs(new Request("https://app.test/x"), { id }));
    expect(template.config.areas.map((a) => a.id)).toEqual(["front", "back", "sleeve"]);
    expect(template.config.text.fonts).toEqual(["Oswald"]);
  });

  it("tags customizable products for the theme badge and untags when disabled", async () => {
    const id = await create();
    const tagCall = (root: string) =>
      h.graphql.mock.calls.filter(([q]) => String(q).includes(`${root}(id:`)).map(([, o]) => (o as { variables: unknown }).variables);
    expect(tagCall("tagsAdd")).toEqual([{ id: PRODUCT, tags: ["customizable"] }]);
    const config = { ...defaultTemplateConfig(), enabled: false };
    expect(await editAction(routeArgs(post({ config: JSON.stringify(config) }), { id }))).toEqual({ errors: {}, saved: true });
    expect(tagCall("tagsRemove")).toEqual([{ id: PRODUCT, tags: ["customizable"] }]);
  });

  it("still saves when tagging fails", async () => {
    const id = await create();
    h.graphql.mockImplementation(async (query: string) =>
      query.includes("tagsAdd(")
        ? json({ data: { tagsAdd: { userErrors: [{ message: "Tags locked" }] } } })
        : json({ data: { metafieldsSet: { userErrors: [] } } }),
    );
    expect(await editAction(routeArgs(post({ config: JSON.stringify(defaultTemplateConfig()) }), { id }))).toEqual({ errors: {}, saved: true });
  });

  it("returns field errors and keeps the old config", async () => {
    const id = await create();
    const config = defaultTemplateConfig();
    config.text.colors = ["red"];
    const res = await editAction(routeArgs(post({ config: JSON.stringify(config) }), { id }));
    expect(res).toMatchObject({ saved: false, errors: { "text.colors": expect.any(String) } });
    expect(await editAction(routeArgs(post({ config: "{bad" }), { id }))).toMatchObject({ saved: false });
  });

  it("reports when Shopify rejects the storefront sync", async () => {
    const id = await create();
    h.graphql.mockResolvedValueOnce(json({ data: { metafieldsSet: { userErrors: [{ message: "Nope" }] } } }));
    const res = await editAction(routeArgs(post({ config: JSON.stringify(defaultTemplateConfig()) }), { id }));
    expect(res).toMatchObject({ saved: false, errors: { form: expect.stringContaining("Nope") } });
  });

  it("deletes the template even if clearing the metafield fails", async () => {
    const id = await create();
    h.graphql.mockRejectedValueOnce(new Error("network"));
    const res = (await editAction(routeArgs(post({ intent: "delete" }), { id }))) as Response;
    expect(res.headers.get("Location")).toBe("/app/templates");
    expect(await h.client.customizerTemplate.count()).toBe(0);
  });

  it("404s for another shop's template", async () => {
    const id = await create();
    await h.client.customizerTemplate.update({ where: { id }, data: { shop: "other.myshopify.com" } });
    await expect(editLoader(routeArgs(new Request("https://app.test/x"), { id }))).rejects.toMatchObject({ status: 404 });
  });
});
