import { gql, type AdminGraphql } from "./shopify-admin.server";

export interface ProductSnapshot {
  id: string;
  title: string;
  handle: string;
  status: "ACTIVE" | "ARCHIVED" | "DRAFT" | "UNLISTED";
  imageUrl: string | null;
}

const PRODUCT_FIELDS = /* GraphQL */ `
  id
  title
  handle
  status
  featuredMedia { preview { image { url(transform: { maxWidth: 400, maxHeight: 400 }) } } }
`;

export const PRODUCT_BY_ID = /* GraphQL */ `
  query ReviewProductById($id: ID!) { product(id: $id) { ${PRODUCT_FIELDS} } }
`;

export const PRODUCTS_PAGE = /* GraphQL */ `
  query ReviewProductsPage($after: String) {
    products(first: 100, after: $after, sortKey: ID) {
      pageInfo { hasNextPage endCursor }
      nodes { ${PRODUCT_FIELDS} }
    }
  }
`;

interface RawProduct {
  id: string;
  title: string;
  handle: string;
  status: string;
  featuredMedia: { preview: { image: { url: string } | null } | null } | null;
}

const STATUSES = new Set(["ACTIVE", "ARCHIVED", "DRAFT", "UNLISTED"]);

export function toProductSnapshot(raw: RawProduct): ProductSnapshot {
  return {
    id: raw.id,
    title: raw.title,
    handle: raw.handle,
    status: (STATUSES.has(raw.status) ? raw.status : "DRAFT") as ProductSnapshot["status"],
    imageUrl: raw.featuredMedia?.preview?.image?.url ?? null,
  };
}

export async function fetchProductById(graphql: AdminGraphql, gid: string): Promise<ProductSnapshot | null> {
  const data = await gql<{ product: RawProduct | null }>(graphql, PRODUCT_BY_ID, { id: gid });
  return data.product ? toProductSnapshot(data.product) : null;
}

export async function* fetchAllProducts(graphql: AdminGraphql): AsyncGenerator<ProductSnapshot> {
  let after: string | null = null;
  for (let page = 0; page < 1000; page++) {
    const data: { products: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: RawProduct[] } } = await gql(
      graphql,
      PRODUCTS_PAGE,
      { after },
    );
    for (const p of data.products.nodes) yield toProductSnapshot(p);
    if (!data.products.pageInfo.hasNextPage) return;
    after = data.products.pageInfo.endCursor;
  }
}
