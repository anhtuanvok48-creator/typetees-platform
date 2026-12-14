import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Development (shopify.app.toml) and production (shopify.app.production.toml)
// are separate Shopify apps. Their scopes, metafields, webhooks and app proxy
// must match, and production must never carry development values.
const root = path.resolve(__dirname, "../../..");
const dev = readFileSync(path.join(root, "shopify.app.toml"), "utf8");
const prod = readFileSync(path.join(root, "shopify.app.production.toml"), "utf8");
const shared = (toml: string) => toml.slice(toml.indexOf("[access_scopes]"), toml.indexOf("[auth]")).trim();
const value = (toml: string, key: string) => toml.match(new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "m"))?.[1];

// Studio's product webhooks are development-only until the production rollout of Studio
// is approved; adding them to production is a deliberate, separate change.
const devOnlyStudioWebhooks = (toml: string) =>
  toml.replace(/ {2}\[\[webhooks\.subscriptions\]\]\n {2}uri = "\/webhooks\/products\/(update|delete)"\n {2}topics = \[ "products\/(update|delete)" \]\n\n/g, "");

describe("production Shopify app config", () => {
  it("has the same scopes, metafields, webhooks and app proxy as development", () => {
    expect(shared(prod)).toBe(devOnlyStudioWebhooks(shared(dev)));
    expect(shared(dev)).toContain('topics = [ "products/update" ]');
    expect(shared(prod)).not.toContain("products/update");
    expect(shared(prod)).toContain('topics = [ "refunds/create" ]');
  });

  it("is a different app with no development or tunnel URLs", () => {
    expect(value(prod, "client_id")).not.toBe(value(dev, "client_id"));
    const settings = prod.replace(/^\s*#.*$/gm, "");
    expect(settings).not.toMatch(/trycloudflare|ngrok|localhost|example\.com|typetees-development/);
    expect(prod).toMatch(/automatically_update_urls_on_dev = false/);
  });

  it("sends OAuth, webhooks and the app proxy to the production app URL", () => {
    const appUrl = value(prod, "application_url")!;
    expect(appUrl).toMatch(/^https:\/\//);
    const redirects = prod.slice(prod.indexOf("redirect_urls")).match(/"([^"]+)"/g)!.map((s) => s.slice(1, -1));
    expect(redirects.length).toBeGreaterThan(0);
    for (const url of redirects) expect(url.startsWith(`${appUrl}/`)).toBe(true);
    // Webhook and proxy URIs are relative, so they follow application_url.
    expect(shared(prod)).not.toMatch(/uri = "https?:/);
    expect(shared(prod)).toMatch(/\[app_proxy\]\s*url = "\/proxy"/);
  });
});
