import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createTestDb } from "../../test/test-db";

const h = vi.hoisted(() => ({
  client: null as unknown as PrismaClient,
  graphql: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
}));
vi.mock("../../db.server", () => ({
  get default() {
    return h.client;
  },
}));
vi.mock("../../shopify.server", () => ({
  authenticate: {
    admin: vi.fn(async () => ({
      session: { shop: "demo.myshopify.com" },
      admin: { graphql: h.graphql },
    })),
  },
}));

import { action as indexAction, loader as indexLoader } from "../app.templates._index";
import { action as editAction, loader as editLoader } from "../app.templates.$id";

let cleanup: () => Promise<void>;
beforeAll(async () => {
  const db = await createTestDb();
  h.client = db.client;
  cleanup = db.cleanup;
});
afterAll(() => cleanup());

const PRODUCT = "gid://shopify/Product/42";
const json = (body: unknown) => new Response(JSON.stringify(body));

beforeEach(async () => {
  await h.client.design.deleteMany();
  await h.client.customizerTemplate.deleteMany();
  h.graphql = vi.fn(async (query: string) => {
    if (query.includes("customizerProductTitle")) {
      return json({ data: { product: { id: PRODUCT, title: "Classic Tee" } } });
    }
    if (query.includes("metafieldsSet")) return json({ data: { metafieldsSet: { userErrors: [] } } });
    if (query.includes("metafieldsDelete")) return json({ data: { metafieldsDelete: { userErrors: [] } } });
    throw new Error(`unexpected query: ${query}`);
  });
});

function post(fields: Record<string, string>) {
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  return new Request("https://app.test/app/templates", { method: "POST", body });
}
const args = (request: Request, params: Record<string, string> = {}) =>
  ({ request, params, context: {} }) as never;

async function createTemplate() {
  const res = (await indexAction(args(post({ productId: PRODUCT })))) as Response;
  return res.headers.get("Location")!.split("/").pop()!;
}

describe("templates index", () => {
  it("creates a template with defaults, syncs the metafield and redirects", async () => {
    const res = (await indexAction(args(post({ productId: PRODUCT })))) as Response;
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toMatch(/^\/app\/templates\/\w+$/);
    expect(h.graphql.mock.calls.some(([q]) => String(q).includes("metafieldsSet"))).toBe(true);

    const data = await indexLoader(args(new Request("https://app.test/app/templates")));
    expect(data.templates).toHaveLength(1);
    expect(data.templates[0]).toMatchObject({ productTitle: "Classic Tee", enabled: true });
  });

  it("redirects to the existing template instead of duplicating", async () => {
    const id = await createTemplate();
    const res = (await indexAction(args(post({ productId: PRODUCT })))) as Response;
    expect(res.headers.get("Location")).toBe(`/app/templates/${id}`);
    expect(await h.client.customizerTemplate.count()).toBe(1);
  });

  it("rejects a non-product id", async () => {
    expect(await indexAction(args(post({ productId: "gid://shopify/Order/1" })))).toEqual({
      error: "Pick a product to customize.",
    });
  });
});

describe("template editor", () => {
  it("404s for an unknown template", async () => {
    await expect(
      editLoader(args(new Request("https://app.test/x"), { id: "missing" })),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("saves valid changes and syncs them to the metafield", async () => {
    const id = await createTemplate();
    h.graphql.mockClear();
    const result = await editAction(
      args(
        post({
          enabled: "on",
          printAreas: "Front",
          fonts: "Inter, Pacifico",
          colors: "#111111",
          maxTextLength: "12",
        }),
        { id },
      ),
    );
    expect(result).toEqual({ errors: {}, saved: true });

    const { template } = await editLoader(args(new Request("https://app.test/x"), { id }));
    expect(template).toMatchObject({ fonts: ["Inter", "Pacifico"], maxTextLength: 12 });

    const [, opts] = h.graphql.mock.calls[0] as [string, { variables: { metafields: { value: string }[] } }];
    expect(JSON.parse(opts.variables.metafields[0].value).colors).toEqual(["#111111"]);
  });

  it("returns field errors and does not save invalid input", async () => {
    const id = await createTemplate();
    const result = await editAction(
      args(post({ printAreas: "", fonts: "Inter", colors: "blue", maxTextLength: "5" }), { id }),
    );
    expect(result).toMatchObject({ saved: false });
    expect(Object.keys((result as { errors: object }).errors).sort()).toEqual(["colors", "printAreas"]);
  });

  it("surfaces a Shopify error as a form error", async () => {
    const id = await createTemplate();
    h.graphql.mockResolvedValueOnce(
      json({ data: { metafieldsSet: { userErrors: [{ field: ["value"], message: "Nope" }] } } }),
    );
    const result = await editAction(
      args(post({ printAreas: "Front", fonts: "Inter", colors: "#000000", maxTextLength: "5" }), { id }),
    );
    expect(result).toMatchObject({ saved: false, errors: { form: expect.stringContaining("Nope") } });
  });

  it("deletes the template and clears the metafield", async () => {
    const id = await createTemplate();
    const res = (await editAction(args(post({ intent: "delete" }), { id }))) as Response;
    expect(res.headers.get("Location")).toBe("/app/templates");
    expect(h.graphql.mock.calls.some(([q]) => String(q).includes("metafieldsDelete"))).toBe(true);
    expect(await h.client.customizerTemplate.count()).toBe(0);
  });
});
