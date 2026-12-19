import type { LoaderFunctionArgs } from "react-router";
import { Form, useLoaderData, useNavigation } from "react-router";
import { authenticate } from "../shopify.server";
import { listReviews, parseFilters, productOptions } from "../services/review-queries.server";

// Review management (spec 4.2): search and filter by product, rating, status and date.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  const filters = parseFilters(new URL(request.url));
  const [list, products] = await Promise.all([listReviews(filters), productOptions()]);
  return { filters, list, products };
};

const STATUS_TONE: Record<string, "warning" | "success" | "critical" | "neutral"> = { PENDING: "warning", PUBLISHED: "success", REJECTED: "critical", HIDDEN: "neutral" };
const STATUS_LABEL: Record<string, string> = { PENDING: "Pending", PUBLISHED: "Published", REJECTED: "Rejected", HIDDEN: "Hidden" };

export default function Reviews() {
  const { filters: f, list, products } = useLoaderData<typeof loader>();
  const nav = useNavigation();
  const pageHref = (page: number) => {
    const p = new URLSearchParams();
    if (f.q) p.set("q", f.q);
    if (f.status) p.set("status", f.status);
    if (f.rating) p.set("rating", String(f.rating));
    if (f.productId) p.set("product", f.productId);
    if (f.from) p.set("from", f.from);
    if (f.to) p.set("to", f.to);
    p.set("page", String(page));
    return `/app/reviews?${p}`;
  };
  return (
    <s-page heading="Reviews">
      <s-section>
        <Form method="get">
          <s-stack gap="base">
            <s-search-field label="Search" labelAccessibilityVisibility="exclusive" name="q" defaultValue={f.q} placeholder="Search text, name, product or order number" />
            <s-grid gridTemplateColumns="repeat(auto-fit, minmax(220px, 1fr))" gap="base">
              <s-select label="Status" name="status" value={f.status}>
                <s-option value="">All</s-option>
                <s-option value="PENDING">Pending</s-option>
                <s-option value="PUBLISHED">Published</s-option>
                <s-option value="REJECTED">Rejected</s-option>
                <s-option value="HIDDEN">Hidden</s-option>
              </s-select>
              <s-select label="Rating" name="rating" value={f.rating ? String(f.rating) : ""}>
                <s-option value="">All</s-option>
                {[5, 4, 3, 2, 1].map((n) => (
                  <s-option key={n} value={String(n)}>
                    {n} star{n > 1 ? "s" : ""}
                  </s-option>
                ))}
              </s-select>
              <s-select label="Product" name="product" value={f.productId}>
                <s-option value="">All</s-option>
                {products.map((p) => (
                  <s-option key={p.id} value={p.id}>
                    {p.title}
                  </s-option>
                ))}
              </s-select>
              <s-date-field label="From" name="from" value={f.from} />
              <s-date-field label="To" name="to" value={f.to} />
            </s-grid>
            <s-stack direction="inline" gap="base">
              <s-button type="submit" variant="primary" loading={nav.state === "loading" || undefined}>
                Apply filters
              </s-button>
              <s-button href="/app/reviews">Clear</s-button>
            </s-stack>
          </s-stack>
        </Form>
      </s-section>
      <s-section padding="none">
        {list.reviews.length === 0 ? (
          <s-box padding="base">
            <s-paragraph>No reviews match these filters.</s-paragraph>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Review</s-table-header>
              <s-table-header>Product</s-table-header>
              <s-table-header>Rating</s-table-header>
              <s-table-header listSlot="secondary">Status</s-table-header>
              <s-table-header>Customer</s-table-header>
              <s-table-header>Submitted</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {list.reviews.map((r) => (
                <s-table-row key={r.id} clickDelegate={`open-${r.id}`}>
                  <s-table-cell>
                    <s-link id={`open-${r.id}`} href={`/app/reviews/${r.id}`}>
                      {r.excerpt.length > 60 ? `${r.excerpt.slice(0, 60)}…` : r.excerpt}
                    </s-link>
                  </s-table-cell>
                  <s-table-cell>{r.productTitle}</s-table-cell>
                  <s-table-cell>
                    <span aria-label={`${r.rating} out of 5 stars`}>
                      {"★".repeat(r.rating)}
                      {"☆".repeat(5 - r.rating)}
                    </span>
                  </s-table-cell>
                  <s-table-cell>
                    <s-badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</s-badge>
                  </s-table-cell>
                  <s-table-cell>
                    {r.name}
                    {r.orderName ? ` · ${r.orderName}` : ""}
                  </s-table-cell>
                  <s-table-cell>{new Date(r.createdAt).toLocaleDateString()}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>
      <s-stack direction="inline" gap="base" alignItems="center">
        <s-text color="subdued">
          {list.total} review{list.total === 1 ? "" : "s"} · page {f.page} of {list.pages}
        </s-text>
        {f.page > 1 && <s-button href={pageHref(f.page - 1)}>Previous</s-button>}
        {f.page < list.pages && <s-button href={pageHref(f.page + 1)}>Next</s-button>}
      </s-stack>
    </s-page>
  );
}
