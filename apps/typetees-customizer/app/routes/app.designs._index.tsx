import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useSearchParams } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";

const FILTERS = {
  ordered: { label: "To print", where: { status: "ordered" } },
  printed: { label: "Printed", where: { status: "printed" } },
  cancelled: { label: "Cancelled", where: { status: "cancelled" } },
  draft: { label: "Not ordered", where: { status: "draft" } },
  all: { label: "All", where: {} },
} as const;
type FilterKey = keyof typeof FILTERS;
const PAGE = 50;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const filter = (url.searchParams.get("status") ?? "ordered") as FilterKey;
  const key: FilterKey = filter in FILTERS ? filter : "ordered";
  const page = Math.max(1, Number(url.searchParams.get("page") ?? 1) || 1);

  const where = { shop: session.shop, ...FILTERS[key].where };
  const [rows, total] = await Promise.all([
    db.design.findMany({
      where,
      orderBy: key === "draft" ? { updatedAt: "desc" } : { orderedAt: "desc" },
      skip: (page - 1) * PAGE,
      take: PAGE,
      include: {
        template: { select: { productTitle: true } },
        files: { where: { kind: { in: ["print_png", "print_pdf"] } }, select: { id: true } },
      },
    }),
    db.design.count({ where }),
  ]);
  return {
    filter: key,
    page,
    pages: Math.max(1, Math.ceil(total / PAGE)),
    total,
    designs: rows.map((d) => ({
      id: d.id,
      summary: d.summary,
      product: d.template.productTitle,
      orderName: d.orderName,
      status: d.status,
      filesReady: d.files.length > 0,
      date: (d.orderedAt ?? d.updatedAt).toISOString(),
    })),
  };
};

const TONE: Record<string, "success" | "info" | "neutral" | "critical" | "warning"> = {
  ordered: "warning",
  printed: "success",
  cancelled: "critical",
  draft: "neutral",
};

export default function DesignsIndex() {
  const { designs, filter, page, pages, total } = useLoaderData<typeof loader>();
  const [, setParams] = useSearchParams();

  return (
    <s-page heading="Designs and print files">
      <s-section padding="none">
        <s-box padding="base">
          <s-stack direction="inline" gap="small">
            {(Object.keys(FILTERS) as FilterKey[]).map((k) => (
              <s-button key={k} variant={k === filter ? "primary" : "secondary"} onClick={() => setParams({ status: k })}>
                {FILTERS[k].label}
              </s-button>
            ))}
          </s-stack>
        </s-box>
        {designs.length === 0 ? (
          <s-box padding="large">
            <s-stack direction="block" gap="small" alignItems="center">
              <s-heading>No designs here</s-heading>
              <s-paragraph>
                {filter === "ordered"
                  ? "Ordered designs show up here as soon as a customer checks out."
                  : "Nothing matches this filter yet."}
              </s-paragraph>
            </s-stack>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Design</s-table-header>
              <s-table-header>Product</s-table-header>
              <s-table-header>Order</s-table-header>
              <s-table-header>Status</s-table-header>
              <s-table-header>Print files</s-table-header>
              <s-table-header>Date</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {designs.map((d) => (
                <s-table-row key={d.id}>
                  <s-table-cell>
                    <s-link href={`/app/designs/${d.id}`}>{d.summary || "Untitled design"}</s-link>
                  </s-table-cell>
                  <s-table-cell>{d.product}</s-table-cell>
                  <s-table-cell>{d.orderName || "—"}</s-table-cell>
                  <s-table-cell>
                    <s-badge tone={TONE[d.status] ?? "neutral"}>{d.status === "ordered" ? "To print" : d.status}</s-badge>
                  </s-table-cell>
                  <s-table-cell>{d.filesReady ? "Ready" : d.status === "draft" ? "—" : "Generating"}</s-table-cell>
                  <s-table-cell>{new Date(d.date).toLocaleDateString()}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
        {pages > 1 && (
          <s-box padding="base">
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-button disabled={page <= 1} onClick={() => setParams({ status: filter, page: String(page - 1) })}>
                Previous
              </s-button>
              <s-text>
                Page {page} of {pages} ({total} designs)
              </s-text>
              <s-button disabled={page >= pages} onClick={() => setParams({ status: filter, page: String(page + 1) })}>
                Next
              </s-button>
            </s-stack>
          </s-box>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
