// Print Queue: the background jobs that render print files, sync order
// metafields and clean up uploads. Statuses are the Job model's own
// (queued | running | done | failed); nothing here invents new ones.
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, Link, useActionData, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { enqueue, jobStats, type JobType } from "../models/jobs.server";
import { BrandHeader, StatusBadge } from "../components/brand";

export const JOB_STATUSES = ["queued", "running", "done", "failed"] as const;
type Status = (typeof JOB_STATUSES)[number];
const FILTERS: Array<{ key: Status | "active"; label: string }> = [
  { key: "active", label: "In progress" },
  { key: "failed", label: "Failed" },
  { key: "done", label: "Completed" },
];
const TYPE_LABEL: Record<string, string> = {
  render_design: "Print files",
  sync_order_metafield: "Order metafield",
  cleanup_uploads: "Upload cleanup",
  render_mockup: "Mockups",
};
const PAGE = 50;

function parsePayload(payload: string): Record<string, unknown> {
  try {
    const v = JSON.parse(payload);
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const url = new URL(request.url);
  const raw = url.searchParams.get("status") ?? "active";
  const filter = FILTERS.some((f) => f.key === raw) ? (raw as Status | "active") : "active";
  const where = { shop, status: filter === "active" ? { in: ["queued", "running"] } : filter };

  const [rows, stats] = await Promise.all([
    db.job.findMany({ where, orderBy: { updatedAt: "desc" }, take: PAGE }),
    jobStats(shop),
  ]);

  const designIds = rows.map((j) => parsePayload(j.payload).designId).filter((v): v is string => typeof v === "string");
  const designs = designIds.length
    ? await db.design.findMany({
        where: { shop, id: { in: designIds } },
        select: { id: true, orderName: true, summary: true, template: { select: { productTitle: true } } },
      })
    : [];
  const byId = new Map(designs.map((d) => [d.id, d]));

  return {
    filter,
    stats: Object.fromEntries(JOB_STATUSES.map((s) => [s, stats[s] ?? 0])) as Record<Status, number>,
    jobs: rows.map((j) => {
      const designId = parsePayload(j.payload).designId;
      const design = typeof designId === "string" ? byId.get(designId) : undefined;
      return {
        id: j.id,
        type: j.type,
        typeLabel: TYPE_LABEL[j.type] ?? j.type,
        status: j.status,
        attempts: j.attempts,
        maxAttempts: j.maxAttempts,
        lastError: j.lastError,
        updatedAt: j.updatedAt.toISOString(),
        runAt: j.runAt.toISOString(),
        design: design ? { id: design.id, orderName: design.orderName, summary: design.summary, product: design.template.productTitle } : null,
        // Retrying re-queues the same job through the queue's own dedupe path.
        retryable: j.status === "failed" && Boolean(j.dedupeKey),
      };
    }),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  if (form.get("intent") !== "retry") return { ok: false, message: "Unknown action" };
  const job = await db.job.findFirst({ where: { id: String(form.get("jobId") ?? ""), shop: session.shop } });
  if (!job) return { ok: false, message: "Job not found" };
  if (job.status !== "failed" || !job.dedupeKey) return { ok: false, message: "Only failed jobs can be retried" };
  await enqueue(job.type as JobType, session.shop, parsePayload(job.payload), { dedupeKey: job.dedupeKey, maxAttempts: job.maxAttempts });
  return { ok: true, message: "Job queued again" };
};

function relative(iso: string) {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

export default function PrintQueue() {
  const { jobs, stats, filter } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const nav = useNavigation();
  const busyId = nav.state !== "idle" ? nav.formData?.get("jobId") : null;

  return (
    <s-page heading="Print queue">
      <div className="tt-admin">
        <BrandHeader eyebrow="Operations" title="Print queue" text="Background jobs that make print files, sync order metafields and tidy uploads. Failed jobs can be queued again." />

        <div className="tt-admin__stats">
          <div className="tt-card tt-card--cobalt"><div className="tt-stat"><span className="tt-stat__label">Queued</span><span className="tt-stat__value">{stats.queued}</span></div></div>
          <div className="tt-card"><div className="tt-stat"><span className="tt-stat__label">Running</span><span className="tt-stat__value">{stats.running}</span></div></div>
          <div className="tt-card"><div className="tt-stat"><span className="tt-stat__label">Completed</span><span className="tt-stat__value">{stats.done}</span></div></div>
          <div className={`tt-card${stats.failed ? " tt-card--pop" : ""}`}><div className="tt-stat"><span className="tt-stat__label">Failed</span><span className="tt-stat__value">{stats.failed}</span></div></div>
        </div>

        {result?.message && (
          <div className={`tt-notice ${result.ok ? "tt-notice--success" : "tt-notice--error"}`} role="status">
            <p>{result.message}</p>
          </div>
        )}

        <nav className="tt-tabs" aria-label="Filter jobs">
          {FILTERS.map((f) => (
            <Link key={f.key} to={`/app/queue?status=${f.key}`} aria-current={f.key === filter ? "page" : undefined}>
              {f.label}
              <span className="tt-count">{f.key === "active" ? stats.queued + stats.running : stats[f.key]}</span>
            </Link>
          ))}
        </nav>

        {jobs.length === 0 ? (
          <div className="tt-empty">
            <div className="tt-empty__mark">0</div>
            <h2 className="tt-display tt-display--lg">Nothing here</h2>
            <p>{filter === "failed" ? "No failed jobs. Everything printed cleanly." : filter === "active" ? "No jobs waiting. New orders add jobs here within seconds." : "Completed jobs show up here."}</p>
          </div>
        ) : (
          <div className="tt-table-wrap">
            <table className="tt-table">
              <thead>
                <tr>
                  <th scope="col">Job</th>
                  <th scope="col">Design</th>
                  <th scope="col">Status</th>
                  <th scope="col">Attempts</th>
                  <th scope="col">Updated</th>
                  <th scope="col"><span className="tt-sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td>
                      <strong>{j.typeLabel}</strong>
                      {j.lastError && j.status !== "done" && <div className="tt-admin__error" title={j.lastError}>{j.lastError}</div>}
                    </td>
                    <td>
                      {j.design ? (
                        <Link to={`/app/designs/${j.design.id}`}>
                          {j.design.orderName ? `${j.design.orderName} · ` : ""}
                          {j.design.product}
                        </Link>
                      ) : (
                        <span className="tt-muted">—</span>
                      )}
                    </td>
                    <td><StatusBadge status={j.status} /></td>
                    <td>{j.attempts}/{j.maxAttempts}</td>
                    <td title={new Date(j.updatedAt).toLocaleString()}>{relative(j.updatedAt)}</td>
                    <td className="tt-admin__actions">
                      {j.retryable && (
                        <Form method="post">
                          <input type="hidden" name="intent" value="retry" />
                          <input type="hidden" name="jobId" value={j.id} />
                          <button className="tt-btn tt-btn--small tt-btn--secondary" type="submit" aria-busy={busyId === j.id ? "true" : undefined}>
                            Retry
                          </button>
                        </Form>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
