import { beforeEach, describe, expect, it, vi } from "vitest";

const { webhook, deleteMany, update } = vi.hoisted(() => ({
  webhook: vi.fn(),
  deleteMany: vi.fn(),
  update: vi.fn(),
}));

vi.mock("../../shopify.server", () => ({ authenticate: { webhook } }));
vi.mock("../../db.server", () => ({
  default: { session: { deleteMany, update } },
}));
const { deleteShopData } = vi.hoisted(() => ({ deleteShopData: vi.fn() }));
vi.mock("../../models/customizer.server", () => ({ deleteShopData }));

import { action as uninstalled } from "../webhooks.app.uninstalled";
import { action as scopesUpdate } from "../webhooks.app.scopes_update";
import { action as compliance } from "../webhooks.compliance";

const args = () =>
  ({
    request: new Request("https://example.com/webhooks", { method: "POST" }),
    params: {},
    context: {},
  }) as unknown as Parameters<typeof uninstalled>[0];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("app/uninstalled webhook", () => {
  it("deletes all sessions for the shop when a session exists", async () => {
    webhook.mockResolvedValue({
      shop: "demo.myshopify.com",
      topic: "APP_UNINSTALLED",
      session: { id: "offline_demo.myshopify.com" },
    });

    const res = await uninstalled(args());

    expect(res.status).toBe(200);
    expect(deleteMany).toHaveBeenCalledWith({
      where: { shop: "demo.myshopify.com" },
    });
  });

  it("is idempotent when the session is already gone", async () => {
    webhook.mockResolvedValue({
      shop: "demo.myshopify.com",
      topic: "APP_UNINSTALLED",
      session: undefined,
    });

    const res = await uninstalled(args());

    expect(res.status).toBe(200);
    expect(deleteMany).not.toHaveBeenCalled();
  });
});

describe("app/scopes_update webhook", () => {
  it("stores the new scopes as a comma-separated string", async () => {
    webhook.mockResolvedValue({
      shop: "demo.myshopify.com",
      topic: "APP_SCOPES_UPDATE",
      session: { id: "offline_demo.myshopify.com" },
      payload: { current: ["write_products", "write_metaobjects"] },
    });

    const res = await scopesUpdate(args());

    expect(res.status).toBe(200);
    expect(update).toHaveBeenCalledWith({
      where: { id: "offline_demo.myshopify.com" },
      data: { scope: "write_products,write_metaobjects" },
    });
  });

  it("does nothing when there is no session", async () => {
    webhook.mockResolvedValue({
      shop: "demo.myshopify.com",
      topic: "APP_SCOPES_UPDATE",
      session: undefined,
      payload: { current: ["write_products"] },
    });

    const res = await scopesUpdate(args());

    expect(res.status).toBe(200);
    expect(update).not.toHaveBeenCalled();
  });

  it("does not crash on a malformed payload without current scopes", async () => {
    webhook.mockResolvedValue({
      shop: "demo.myshopify.com",
      topic: "APP_SCOPES_UPDATE",
      session: { id: "offline_demo.myshopify.com" },
      payload: {},
    });

    const res = await scopesUpdate(args());

    expect(res.status).toBe(200);
  });
});

describe("compliance webhooks", () => {
  it("deletes all shop data on shop/redact", async () => {
    webhook.mockResolvedValue({ shop: "demo.myshopify.com", topic: "SHOP_REDACT" });
    const res = await compliance(args());
    expect(res.status).toBe(200);
    expect(deleteShopData).toHaveBeenCalledWith("demo.myshopify.com");
  });

  it.each(["CUSTOMERS_DATA_REQUEST", "CUSTOMERS_REDACT"])("acknowledges %s", async (topic) => {
    webhook.mockResolvedValue({ shop: "demo.myshopify.com", topic });
    const res = await compliance(args());
    expect(res.status).toBe(200);
    expect(deleteShopData).not.toHaveBeenCalled();
  });
});
