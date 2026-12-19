import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { shopTimeZone } from "../lib/admin-actor.server";
import { dashboardMetrics, listReviews, parseFilters } from "../services/review-queries.server";

// Dashboard (spec 4.1): every number is counted from the review records.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);
  const tz = await shopTimeZone(admin.graphql as never);
  const metrics = await dashboardMetrics(new Date(), tz);
  const pending = await listReviews({ ...parseFilters(new URL("http://x/?status=PENDING")), page: 1 });
  return { metrics, pending: pending.reviews.slice(0, 5), pendingTotal: pending.total };
};

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <s-box padding="base" borderWidth="base" borderRadius="base" minInlineSize="160px">
      <s-stack gap="small-200">
        <s-text color="subdued">{label}</s-text>
        <s-heading>{String(value)}</s-heading>
      </s-stack>
    </s-box>
  );
}

export default function Dashboard() {
  const { metrics: m, pending, pendingTotal } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Dashboard">
      <s-section>
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(160px, 1fr))" gap="base">
          <Metric label="Total reviews" value={m.total} />
          <Metric label="Published" value={m.published} />
          <Metric label="Pending" value={m.pending} />
          <Metric label="Average rating" value={m.average === null ? "No published reviews" : `${m.average.toFixed(2)} ★`} />
          <Metric label="Reviews today" value={m.today} />
          <Metric label="Reviews this month" value={m.thisMonth} />
        </s-grid>
        <s-paragraph>
          <s-text color="subdued">Today and this month use the store's time zone ({m.timeZone}). The average counts published reviews only.</s-text>
        </s-paragraph>
      </s-section>
      <s-section heading={`Waiting for approval (${pendingTotal})`}>
        {pending.length === 0 ? (
          <s-paragraph>Nothing to review right now.</s-paragraph>
        ) : (
          <s-stack gap="base">
            {pending.map((r) => (
              <s-clickable key={r.id} href={`/app/reviews/${r.id}`} padding="base" border="base" borderRadius="base">
                <s-stack gap="small-200">
                  <s-text type="strong">
                    {"★".repeat(r.rating)}
                    {"☆".repeat(5 - r.rating)} · {r.productTitle}
                  </s-text>
                  <s-text>{r.excerpt}</s-text>
                  <s-text color="subdued">
                    {r.name}
                    {r.orderName ? ` · ${r.orderName}` : ""} · {new Date(r.createdAt).toLocaleString()}
                  </s-text>
                </s-stack>
              </s-clickable>
            ))}
            {pendingTotal > pending.length && <s-link href="/app/reviews?status=PENDING">See all pending reviews</s-link>}
          </s-stack>
        )}
      </s-section>
    </s-page>
  );
}
