import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { checkHealth } from "../services/health.server";
import { storage } from "../services/storage.server";
import { BrandHeader, Stat, StatusBadge } from "../components/brand";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const [templates, enabled, toPrint, printed, cancelled, drafts, failedJobs, pendingJobs, recent, health] = await Promise.all([
    db.customizerTemplate.count({ where: { shop } }),
    db.customizerTemplate.count({ where: { shop, enabled: true } }),
    db.design.count({ where: { shop, status: "ordered" } }),
    db.design.count({ where: { shop, status: "printed" } }),
    db.design.count({ where: { shop, status: "cancelled" } }),
    db.design.count({ where: { shop, status: "draft" } }),
    db.job.count({ where: { shop, status: "failed" } }),
    db.job.count({ where: { shop, status: { in: ["queued", "running"] } } }),
    db.design.findMany({
      where: { shop, status: { in: ["ordered", "printed", "cancelled"] } },
      orderBy: { orderedAt: "desc" },
      take: 5,
      select: { id: true, orderName: true, status: true, summary: true, template: { select: { productTitle: true } } },
    }),
    checkHealth(db, storage().name),
  ]);
  return {
    templates,
    enabled,
    toPrint,
    printed,
    cancelled,
    drafts,
    failedJobs,
    pendingJobs,
    recent: recent.map((d) => ({ id: d.id, orderName: d.orderName, status: d.status, summary: d.summary, product: d.template.productTitle })),
    health: { database: health.database, storage: health.storage, release: health.release ?? null },
  };
};

export default function Index() {
  const s = useLoaderData<typeof loader>();
  return (
    <s-page heading="Typetees">
      <div className="tt-admin">
        <BrandHeader eyebrow="Typetees Customizer" title="What’s printing today?" text="Orders, designs and print files at a glance.">
          <s-link href="/app/designs?status=ordered">
            <span className="tt-btn tt-btn--lime">Designs to print</span>
          </s-link>
        </BrandHeader>

        {s.failedJobs > 0 && (
          <s-banner tone="critical" heading={`${s.failedJobs} job${s.failedJobs === 1 ? "" : "s"} failed`}>
            Open the Print queue to see the error and retry.{" "}
            <s-link href="/app/queue?status=failed">See failed jobs</s-link>
          </s-banner>
        )}

        <div className="tt-admin__stats">
          <Stat label="Designs to print" value={s.toPrint} href="/app/designs?status=ordered" tone="cobalt" />
          <Stat label="Printed" value={s.printed} href="/app/designs?status=printed" />
          <Stat label="Files being generated" value={s.pendingJobs} href="/app/queue" />
          <Stat label="Failed jobs" value={s.failedJobs} href="/app/queue?status=failed" tone={s.failedJobs ? "pop" : undefined} />
          <Stat label="Customizable products" value={s.enabled} href="/app/templates" />
        </div>

        <div className="tt-admin__grid">
          <section className="tt-card" aria-labelledby="recent-orders">
            <h2 id="recent-orders" className="tt-admin__section-title">Recent ordered designs</h2>
            {s.recent.length === 0 ? (
              <p className="tt-muted">Ordered designs show up here as soon as a customer checks out.</p>
            ) : (
              <ul className="tt-admin__list">
                {s.recent.map((d) => (
                  <li key={d.id}>
                    <s-link href={`/app/designs/${d.id}`}>
                      {d.orderName ? `${d.orderName} · ` : ""}
                      {d.product}
                    </s-link>
                    <StatusBadge status={d.status} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="tt-card" aria-labelledby="design-overview">
            <h2 id="design-overview" className="tt-admin__section-title">Designs</h2>
            <ul className="tt-admin__list">
              <li><span>To print</span><StatusBadge status="ordered" /><strong>{s.toPrint}</strong></li>
              <li><span>Printed</span><StatusBadge status="printed" /><strong>{s.printed}</strong></li>
              <li><span>Cancelled or refunded</span><StatusBadge status="cancelled" /><strong>{s.cancelled}</strong></li>
              <li><span>Saved, not ordered</span><StatusBadge status="draft" /><strong>{s.drafts}</strong></li>
            </ul>
          </section>

          <section className="tt-card" aria-labelledby="system-health">
            <h2 id="system-health" className="tt-admin__section-title">System health</h2>
            <ul className="tt-admin__list">
              <li>
                <span>Database</span>
                <span className={`tt-badge ${s.health.database === "ok" ? "tt-badge--success" : "tt-badge--error"}`}>
                  <i className="tt-dot" aria-hidden="true" />
                  {s.health.database === "ok" ? "Connected" : "Unreachable"}
                </span>
              </li>
              <li><span>File storage</span><span className="tt-badge">{s.health.storage}</span></li>
              <li><span>Print queue</span><span className="tt-badge">{s.pendingJobs} active · {s.failedJobs} failed</span></li>
              {s.health.release && <li><span>Release</span><code>{s.health.release}</code></li>}
            </ul>
          </section>
        </div>

        <section className="tt-card" aria-labelledby="setup">
          <h2 id="setup" className="tt-admin__section-title">Set up</h2>
          <ol className="tt-admin__steps">
            <li className={s.templates > 0 ? "is-done" : undefined}>
              <span><s-link href="/app/templates">Add a product</s-link> and choose its print areas, fonts, colors and upload rules.</span>
            </li>
            <li>
              <span>In your theme editor, add the <strong>Typetees customizer</strong> block to the product page.</span>
            </li>
            <li>
              <span>Place a test order. Its print files appear in the Print queue and under Designs to print within seconds.</span>
            </li>
          </ol>
        </section>
      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
