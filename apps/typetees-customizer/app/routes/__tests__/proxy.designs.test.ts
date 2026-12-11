import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { createTestDb } from "../../test/test-db";

const h = vi.hoisted(() => ({
  client: null as unknown as PrismaClient,
  session: { shop: "demo.myshopify.com" } as { shop: string } | undefined,
}));
vi.mock("../../db.server", () => ({
  get default() {
    return h.client;
  },
}));
vi.mock("../../shopify.server", () => ({
  authenticate: { public: { appProxy: vi.fn(async () => ({ session: h.session })) } },
}));

import { action, toProductGid } from "../proxy.designs";
import { upsertTemplate } from "../../models/customizer.server";

let cleanup: () => Promise<void>;
beforeAll(async () => {
  const db = await createTestDb();
  h.client = db.client;
  cleanup = db.cleanup;
});
afterAll(() => cleanup());

const SHOP = "demo.myshopify.com";
const config = {
  enabled: true,
  printAreas: ["Front", "Back"],
  fonts: ["Inter"],
  colors: ["#000000", "#FFFFFF"],
  maxTextLength: 12,
};

beforeEach(async () => {
  h.session = { shop: SHOP };
  await h.client.design.deleteMany();
  await h.client.customizerTemplate.deleteMany();
  await upsertTemplate(SHOP, { id: "gid://shopify/Product/42", title: "Tee" }, config);
});

const call = (body: unknown, method = "POST") =>
  action({
    request: new Request("https://app.test/proxy/designs?shop=demo.myshopify.com", {
      method,
      headers: { "Content-Type": "application/json" },
      body: method === "GET" ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    }),
    params: {},
    context: {},
  } as never);

const good = {
  productId: "42",
  variantId: "7",
  text: "Hello",
  printArea: "Back",
  font: "Inter",
  color: "#ffffff",
};

describe("toProductGid", () => {
  it("converts numeric ids and passes GIDs through", () => {
    expect(toProductGid(42)).toBe("gid://shopify/Product/42");
    expect(toProductGid("gid://shopify/Product/42")).toBe("gid://shopify/Product/42");
    expect(toProductGid("abc")).toBeNull();
  });
});

describe("POST /proxy/designs", () => {
  it("saves a valid design and returns its id and cart properties", async () => {
    const res = await call(good);
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.properties).toEqual({
      "Custom text": "Hello",
      Font: "Inter",
      Color: "#FFFFFF",
      "Print area": "Back",
      _design_id: body.designId,
    });
    const saved = await h.client.design.findUniqueOrThrow({ where: { id: body.designId } });
    expect(saved).toMatchObject({ shop: SHOP, variantId: "gid://shopify/ProductVariant/7" });
  });

  it("returns 422 with field errors for an invalid design", async () => {
    const res = await call({ ...good, text: "x".repeat(13), font: "Comic Sans" });
    expect(res.status).toBe(422);
    expect(Object.keys((await res.json()).errors).sort()).toEqual(["font", "text"]);
    expect(await h.client.design.count()).toBe(0);
  });

  it("404s for a product without a template", async () => {
    expect((await call({ ...good, productId: "999" })).status).toBe(404);
  });

  it("does not use another shop's template", async () => {
    h.session = { shop: "other.myshopify.com" };
    expect((await call(good)).status).toBe(404);
  });

  it("401s when the app isn't installed", async () => {
    h.session = undefined;
    expect((await call(good)).status).toBe(401);
  });

  it("rejects bad JSON and oversized bodies", async () => {
    expect((await call("{not json")).status).toBe(400);
    expect((await call("[1,2]")).status).toBe(400);
    expect((await call({ ...good, pad: "x".repeat(5000) })).status).toBe(413);
  });

  it("rejects a disabled template", async () => {
    await upsertTemplate(SHOP, { id: "gid://shopify/Product/42", title: "Tee" }, { ...config, enabled: false });
    const res = await call(good);
    expect(res.status).toBe(422);
    expect((await res.json()).errors).toHaveProperty("template");
  });
});
