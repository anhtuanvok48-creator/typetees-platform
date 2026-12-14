// Typetees Studio: applications (Milestone 6, dev only, behind STUDIO_ENABLED).
// Which artwork version is on which Shopify product, and in what state.
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { BrandHeader, StudioBadge } from "../components/brand";
import { requireStudio } from "../models/studio-admin.server";
import { listApplications } from "../models/studio-applications.server";
import { studioWriteRefusal } from "../studio/shopify/guard.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  requireStudio();
  const { session } = await authenticate.admin(request);
  const apps = await listApplications(session.shop);
  return {
    writeRefusal: studioWriteRefusal(session.shop),
    applications: apps.map((a) => ({
      id: a.id,
      artwork: a.artwork.title,
      base: a.productBaseKey,
      mode: a.mode,
      status: a.status,
      product: a.shopifyProductId,
      handle: a.shopifyHandle,
      current: a.currentVersion?.version ?? null,
      prepared: a.preparedVersion?.version ?? null,
      updatedAt: a.updatedAt.toISOString(),
      lastError: a.lastError,
    })),
  };
};

export default function StudioApplications() {
  const { applications, writeRefusal } = useLoaderData<typeof loader>();
  return (
    <s-page heading="Studio applications">
      <div className="tt-admin">
        <BrandHeader eyebrow="Typetees Studio · dev" title="Applications" text="Approved artwork versions on Shopify products. Prepare, preview, then apply in the background.">
          <Link className="tt-btn tt-btn--lime" to="/app/studio/applications/new">
            New application
          </Link>
          <Link className="tt-btn tt-btn--secondary" to="/app/studio">
            Studio overview
          </Link>
        </BrandHeader>

        {writeRefusal && (
          <div className="tt-notice tt-notice--error" role="status">
            <p>Shopify writes are off for this store: {writeRefusal} You can still prepare and preview.</p>
          </div>
        )}

        <section className="tt-card" aria-labelledby="apps-title">
          <h2 id="apps-title" className="tt-admin__section-title">Applications</h2>
          {applications.length === 0 ? (
            <p className="tt-studio__meta">No applications yet. Start with “New application”.</p>
          ) : (
            <div className="tt-table-wrap">
              <table className="tt-table">
                <thead>
                  <tr>
                    <th scope="col">Artwork</th>
                    <th scope="col">Mode</th>
                    <th scope="col">Status</th>
                    <th scope="col">Shopify product</th>
                    <th scope="col">Version</th>
                    <th scope="col">Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {applications.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <Link to={`/app/studio/applications/${a.id}`}>
                          <strong>{a.artwork}</strong>
                        </Link>
                        <br />
                        <span className="tt-studio__meta">{a.base}</span>
                        {a.lastError && <div className="tt-admin__error" title={a.lastError}>{a.lastError}</div>}
                      </td>
                      <td><StudioBadge status={a.mode} /></td>
                      <td><StudioBadge status={a.status} /></td>
                      <td>{a.handle ?? <span className="tt-studio__meta">Not created yet</span>}</td>
                      <td>
                        {a.current ? `v${a.current}` : "—"}
                        {a.prepared && a.prepared !== a.current ? <span className="tt-studio__meta"> → v{a.prepared} prepared</span> : null}
                      </td>
                      <td className="tt-studio__meta">{new Date(a.updatedAt).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
