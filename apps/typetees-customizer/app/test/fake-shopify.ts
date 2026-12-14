// An in-memory Shopify Admin GraphQL fake for Milestone 6 tests. It answers
// the named operations in app/studio/shopify/product.server.ts with the
// behaviour verified in the Phase 6.1 spike:
//   - productSet(files:) replaces the gallery (media left out are deleted);
//   - productSet without files leaves media untouched;
//   - productSet(variants:) is the complete variant set;
//   - productSet(tags:) replaces the tag list;
//   - productUpdate(media:) appends.
// Failure injection: fail(op, "before") throws before the operation runs,
// fail(op, "after") runs it and then loses the response.

export interface FakeVariant {
  id: string;
  title: string;
  position: number;
  sku: string | null;
  price: string;
  selectedOptions: { name: string; value: string }[];
}
export interface FakeMedia {
  id: string;
  alt: string | null;
  status: string;
  url: string;
}
export interface FakeProduct {
  id: string;
  handle: string;
  title: string;
  status: string;
  descriptionHtml: string;
  vendor: string;
  productType: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  options: { name: string; values: string[] }[];
  variants: FakeVariant[];
  media: FakeMedia[];
  /** "$app" metafields by key, plus other namespaces as "ns.key". */
  metafields: Record<string, { type: string; value: string }>;
}
export interface FakeOrder {
  name: string;
  createdAt: string;
  processedAt: string | null;
  productIds: string[];
}

type Failure = "before" | "after";

const APP_NS = "app--1234--";

export function createFakeShopify(opts: { shopCreatedAt?: string; scopes?: string[] } = {}) {
  let seq = 1000;
  let clock = Date.parse("2026-12-14T10:00:00Z");
  const tick = () => new Date((clock += 1000)).toISOString();
  const state = {
    shopCreatedAt: opts.shopCreatedAt ?? "2026-12-11T04:18:07Z",
    scopes: opts.scopes ?? ["read_products", "write_products", "read_orders", "write_orders"],
    products: new Map<string, FakeProduct>(),
    orders: [] as FakeOrder[],
    ordersCountOverride: null as null | { count: number; precision: string },
    /** Every operation, in order, with its variables. */
    calls: [] as { op: string; variables: Record<string, unknown> }[],
    failures: new Map<string, Failure[]>(),
    uploads: [] as { url: string; fields: string[] }[],
  };

  function fail(op: string, when: Failure, times = 1) {
    const list = state.failures.get(op) ?? [];
    for (let i = 0; i < times; i++) list.push(when);
    state.failures.set(op, list);
  }

  function addProduct(p: Partial<FakeProduct> & { handle: string; title: string }) {
    const id = `gid://shopify/Product/${++seq}`;
    const now = tick();
    const product: FakeProduct = {
      id,
      status: "DRAFT",
      descriptionHtml: "",
      vendor: "Typetees",
      productType: "",
      tags: [],
      createdAt: now,
      updatedAt: now,
      options: [{ name: "Title", values: ["Default Title"] }],
      variants: [],
      media: [],
      metafields: {},
      ...p,
    };
    state.products.set(id, product);
    return product;
  }
  const newVariantId = () => `gid://shopify/ProductVariant/${++seq}`;
  const newMediaId = () => `gid://shopify/MediaImage/${++seq}`;
  const touch = (p: FakeProduct) => (p.updatedAt = tick());

  function productHead(p: FakeProduct) {
    return {
      id: p.id,
      handle: p.handle,
      title: p.title,
      status: p.status,
      descriptionHtml: p.descriptionHtml,
      vendor: p.vendor,
      productType: p.productType,
      tags: p.tags,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      options: p.options.map((o, i) => ({ name: o.name, position: i + 1, optionValues: o.values.map((name) => ({ name })) })),
      customizer: p.metafields.customizer ? { value: p.metafields.customizer.value } : null,
      studio: p.metafields.studio ? { value: p.metafields.studio.value } : null,
      fulfillment: p.metafields.fulfillment ? { value: p.metafields.fulfillment.value } : null,
    };
  }
  const page = <T,>(nodes: T[]) => ({ nodes, pageInfo: { hasNextPage: false, endCursor: null } });
  const variantNode = (v: FakeVariant) => ({ ...v, barcode: null, compareAtPrice: null, inventoryPolicy: "CONTINUE", taxable: true, inventoryItem: { tracked: false, requiresShipping: true, unitCost: null, measurement: null } });

  type Vars = Record<string, unknown>;
  type Input = Record<string, unknown> & {
    variants?: { id?: string; optionValues: { optionName: string; name: string }[]; sku?: string; price?: string }[];
    files?: { id?: string; originalSource?: string }[];
    metafields?: { namespace: string; key: string; type: string; value: string }[];
    productOptions?: { name: string; values: { name: string }[] }[];
  };

  const ops: Record<string, (v: Vars, query: string) => unknown> = {
    studioProduct: (v) => ({ product: state.products.has(v.id as string) ? productHead(state.products.get(v.id as string)!) : null }),
    studioProductPage: (v, query) => {
      const p = state.products.get(v.id as string);
      if (!p) return { product: null };
      if (/\bvariants\(/.test(query)) return { product: { variants: page(p.variants.map(variantNode)) } };
      if (/\bmedia\(/.test(query)) return { product: { media: page(p.media.map((m) => ({ id: m.id, alt: m.alt, status: m.status, mediaContentType: "IMAGE", image: { url: m.url, width: 100, height: 100 } }))) } };
      return {
        product: {
          metafields: page(Object.entries(p.metafields).map(([k, m]) => (k.includes(".") ? { namespace: k.split(".")[0], key: k.split(".")[1], type: m.type, value: m.value } : { namespace: APP_NS, key: k, type: m.type, value: m.value }))),
        },
      };
    },
    studioHandle: (v) => ({ productByIdentifier: [...state.products.values()].find((p) => p.handle === (v.h as string)) ? { id: [...state.products.values()].find((p) => p.handle === (v.h as string))!.id } : null }),
    studioSku: (v) => {
      const sku = /sku:"(.*)"/.exec(v.q as string)?.[1] ?? "";
      const nodes = [...state.products.values()].flatMap((p) => p.variants.filter((x) => (x.sku ?? "").startsWith(sku)).map((x) => ({ id: x.id, sku: x.sku, product: { id: p.id, title: p.title } })));
      return { productVariants: { nodes } };
    },
    studioOrderMeta: () => ({ shop: { createdAt: state.shopCreatedAt }, currentAppInstallation: { accessScopes: state.scopes.map((handle) => ({ handle })) } }),
    studioProductOrders: (v) => {
      const id = /product_id:(\d+)/.exec(v.q as string)?.[1];
      return { orders: page(state.orders.filter((o) => o.productIds.some((p) => p.endsWith(`/${id}`))).map((o) => ({ id: `gid://shopify/Order/${o.name}` }))) };
    },
    studioAllOrders: () => ({ orders: page(state.orders.map((o) => ({ name: o.name, createdAt: o.createdAt, processedAt: o.processedAt }))) }),
    studioOrdersCount: () => ({ ordersCount: state.ordersCountOverride ?? { count: state.orders.length, precision: "EXACT" } }),

    studioProductSet: (v) => productSet(v),
    studioProductSetFiles: (v) => productSet(v),
    studioStage: (v) => {
      const input = v.input as { filename: string }[];
      return {
        stagedUploadsCreate: {
          stagedTargets: input.map((f) => ({ url: `https://upload.test/bucket?X-Signature=secret-${f.filename}`, resourceUrl: `https://upload.test/r/${++seq}/${f.filename}`, parameters: [{ name: "policy", value: "secret-policy" }] })),
          userErrors: [],
        },
      };
    },
    studioAppendMedia: (v) => {
      const p = state.products.get((v.product as { id: string }).id);
      if (!p) return { productUpdate: { product: null, userErrors: [{ field: ["id"], message: "Product does not exist" }] } };
      for (const m of v.media as { originalSource: string; alt: string }[]) {
        const id = newMediaId();
        p.media.push({ id, alt: m.alt, status: "READY", url: `https://cdn.test/${id.split("/").pop()}.png` });
      }
      touch(p);
      return { productUpdate: { product: { id: p.id }, userErrors: [] } };
    },
    studioMetafields: (v) => {
      for (const m of v.m as { ownerId: string; key: string; type: string; value: string }[]) {
        const p = state.products.get(m.ownerId);
        if (!p) return { metafieldsSet: { metafields: null, userErrors: [{ field: ["ownerId"], message: "Owner does not exist", code: "INVALID" }] } };
        p.metafields[m.key] = { type: m.type, value: m.value };
        touch(p);
      }
      return { metafieldsSet: { metafields: (v.m as { key: string }[]).map((m) => ({ key: m.key })), userErrors: [] } };
    },
    studioMetafieldsDelete: (v) => {
      for (const m of v.m as { ownerId: string; key: string }[]) {
        const p = state.products.get(m.ownerId);
        if (p) {
          delete p.metafields[m.key];
          touch(p);
        }
      }
      return { metafieldsDelete: { userErrors: [] } };
    },
    studioTagsAdd: (v) => {
      const p = state.products.get(v.id as string);
      if (!p) return { tagsAdd: { userErrors: [{ field: ["id"], message: "Not found" }] } };
      for (const t of v.tags as string[]) if (!p.tags.includes(t)) p.tags.push(t);
      touch(p);
      return { tagsAdd: { userErrors: [] } };
    },
    studioProductDelete: (v) => {
      const id = (v.input as { id: string }).id;
      const existed = state.products.delete(id);
      return { productDelete: { deletedProductId: existed ? id : null, userErrors: existed ? [] : [{ field: ["id"], message: "Product does not exist" }] } };
    },
  };

  function productSet(v: Vars) {
    const input = v.input as Input;
    const identifier = v.identifier as { id: string } | null;
    let p: FakeProduct | undefined;
    if (identifier?.id) {
      p = state.products.get(identifier.id);
      if (!p) return { productSet: { product: null, userErrors: [{ field: ["id"], message: "Product does not exist", code: "PRODUCT_DOES_NOT_EXIST" }] } };
    } else {
      if ([...state.products.values()].some((x) => x.handle === input.handle)) {
        return { productSet: { product: null, userErrors: [{ field: ["input", "handle"], message: "Handle has already been taken", code: "TAKEN" }] } };
      }
      p = addProduct({ handle: input.handle as string, title: input.title as string });
    }
    for (const k of ["title", "handle", "status", "vendor", "productType", "descriptionHtml"] as const) if (input[k] !== undefined) (p as unknown as Record<string, unknown>)[k] = input[k];
    if (input.tags) p.tags = [...(input.tags as string[])];
    if (input.productOptions) p.options = input.productOptions.map((o) => ({ name: o.name, values: o.values.map((x) => x.name) }));
    if (input.variants) {
      p.variants = input.variants.map((x, i) => {
        const existing = x.id ? p!.variants.find((e) => e.id === x.id) : undefined;
        return {
          id: existing?.id ?? newVariantId(),
          title: x.optionValues.map((o) => o.name).join(" / "),
          position: i + 1,
          sku: x.sku ?? existing?.sku ?? null,
          price: x.price ?? existing?.price ?? "0.00",
          selectedOptions: x.optionValues.map((o) => ({ name: o.optionName, value: o.name })),
        };
      });
    }
    if (input.files) {
      // Replace semantics: media not listed are deleted.
      p.media = input.files.map((f) => p!.media.find((m) => m.id === f.id)).filter((m): m is FakeMedia => Boolean(m));
    }
    for (const m of input.metafields ?? []) if (m.namespace === "$app") p.metafields[m.key] = { type: m.type, value: m.value };
    touch(p);
    return { productSet: { product: { id: p.id, handle: p.handle, updatedAt: p.updatedAt, variants: { nodes: p.variants.map((x) => ({ id: x.id, sku: x.sku, selectedOptions: x.selectedOptions })) } }, userErrors: [] } };
  }

  /** An Admin `graphql` function (as authenticate.admin / unauthenticated.admin return). */
  async function graphql(query: string, options?: { variables?: Vars }) {
    const op = /(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? "anonymous";
    const variables = options?.variables ?? {};
    state.calls.push({ op, variables });
    const handler = ops[op];
    if (!handler) throw new Error(`fake-shopify: unknown operation ${op}`);
    const failure = state.failures.get(op)?.shift();
    if (failure === "before") throw new Error(`fake-shopify: network error before ${op}`);
    const data = handler(variables, query);
    if (failure === "after") throw new Error(`fake-shopify: response of ${op} lost`);
    return new Response(JSON.stringify({ data }));
  }

  /** Staged-upload POST stand-in: records field names only. */
  async function uploadFetch(url: string, init: { body: FormData }) {
    state.uploads.push({ url, fields: [...init.body.keys()] });
    return { ok: true, status: 204 };
  }

  /** Image download stand-in for backups: deterministic bytes per URL. */
  async function download(url: string) {
    return { ok: true, status: 200, bytes: Buffer.from(`image-bytes:${url}`), contentType: "image/png" };
  }

  const mutations = () => state.calls.filter((c) => !/^studio(Product|ProductPage|Handle|Sku|OrderMeta|ProductOrders|AllOrders|OrdersCount)$/.test(c.op));

  return { state, graphql, uploadFetch, download, fail, addProduct, mutations, newVariantId, newMediaId };
}

export type FakeShopify = ReturnType<typeof createFakeShopify>;
