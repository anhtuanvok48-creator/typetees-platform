import { describe, expect, it, beforeAll } from "vitest";
import { normalizeOrderName, numericId, toGid } from "../ids";
import { displayName, FALLBACK_DISPLAY_NAME } from "../display-name";
import { decrypt, emailHash, encrypt, normalizeEmail } from "../crypto.server";

beforeAll(() => {
  process.env.EMAIL_HASH_SECRET = "11".repeat(32);
  process.env.DATA_ENCRYPTION_KEY = "22".repeat(32);
});

describe("Shopify ids (decision 0001)", () => {
  it("accepts numeric ids and matching GIDs only", () => {
    expect(toGid("Order", 123)).toBe("gid://shopify/Order/123");
    expect(toGid("Order", "123")).toBe("gid://shopify/Order/123");
    expect(toGid("Order", "gid://shopify/Order/123")).toBe("gid://shopify/Order/123");
    expect(toGid("Order", "gid://shopify/Product/123")).toBeNull();
    expect(toGid("Order", "#1001")).toBeNull();
    expect(toGid("Order", "1; DROP TABLE")).toBeNull();
    expect(toGid("Order", "0")).toBeNull();
    expect(toGid("Order", undefined)).toBeNull();
    expect(numericId("gid://shopify/Order/123")).toBe("123");
  });
  it("normalizes typed order numbers to Shopify order names", () => {
    expect(normalizeOrderName("1001")).toBe("#1001");
    expect(normalizeOrderName(" #1001 ")).toBe("#1001");
    expect(normalizeOrderName("10 01")).toBeNull();
    expect(normalizeOrderName('1001" OR name:*')).toBeNull();
    expect(normalizeOrderName("")).toBeNull();
    expect(normalizeOrderName(1001)).toBeNull();
  });
});

describe("display name (spec 2.4)", () => {
  it.each([
    ["Emily", "Johnson", "Emily J."],
    ["Michael", "Brown", "Michael B."],
    ["David", null, "David"],
    [null, null, FALLBACK_DISPLAY_NAME],
    ["", "  ", FALLBACK_DISPLAY_NAME],
    ["Emily Johnson", null, "Emily J."],
    [null, "Johnson", FALLBACK_DISPLAY_NAME],
    ["emily@example.com", null, FALLBACK_DISPLAY_NAME],
    ["  anh   tuan ", "nguyen", "anh N."],
    ["Élodie", "Øster", "Élodie Ø."],
    ["<script>", "x", "script X."],
  ])("%s %s -> %s", (first, last, expected) => {
    expect(displayName(first, last)).toBe(expected);
  });
  it("never contains the full last name", () => {
    expect(displayName("Emily", "Johnson")).not.toContain("Johnson");
  });
});

describe("email protection", () => {
  it("normalizes case and whitespace only", () => {
    expect(normalizeEmail("  Emily.Johnson@Example.COM ")).toBe("emily.johnson@example.com");
    expect(normalizeEmail("a+tag@x.io")).toBe("a+tag@x.io");
    expect(normalizeEmail("not-an-email")).toBeNull();
    expect(normalizeEmail(42)).toBeNull();
  });
  it("hashes with a key and is stable", () => {
    const a = emailHash("emily@example.com");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(emailHash("emily@example.com")).toBe(a);
    expect(a).not.toContain("emily");
  });
  it("encrypts with a random IV and detects tampering", () => {
    const c1 = encrypt("emily@example.com");
    const c2 = encrypt("emily@example.com");
    expect(c1).not.toBe(c2);
    expect(c1).not.toContain("emily");
    expect(decrypt(c1)).toBe("emily@example.com");
    const parts = c1.split(".");
    parts[3] = Buffer.from("x" + Buffer.from(parts[3], "base64").toString("latin1"), "latin1").toString("base64");
    expect(() => decrypt(parts.join("."))).toThrow();
  });
});
