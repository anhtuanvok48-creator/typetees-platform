// Typetees Studio overview (dev only, behind STUDIO_ENABLED): Product Bases,
// Artworks and Mockup Templates of the shop, and the ceramic mug import.
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, Link, useActionData, useLoaderData, useNavigation } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { BrandHeader, StudioBadge } from "../components/brand";
import { StudioImportError, importMugPilot, mugImportSources, requireStudio, studioOverview } from "../models/studio-admin.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  requireStudio();
  const { session } = await authenticate.admin(request);
  const { bases, artworks, templates } = await studioOverview(session.shop);
  return {
    bases: bases.map((b) => ({
      id: b.id,
      key: b.key,
      version: b.version,
      name: b.name,
      category: b.category,
      status: b.status,
      locked: Boolean(b.lockedAt),
      variants: b.variants.map((v) => v.key),
      areas: b.productionTemplates.map((t) => `${t.label} ${Number(t.widthMm)}×${Number(t.heightMm)} mm @ ${t.dpi} dpi`),
    })),
    artworks: artworks.map((a) => ({
      id: a.id,
      key: a.key,
      title: a.title,
      versions: a.versions.map((v) => ({ id: v.id, version: v.version, status: v.status, locked: Boolean(v.lockedAt), base: `${v.productBase.key} v${v.productBase.version}`, mockups: v._count.generatedMockups })),
    })),
    templates: templates.map((t) => ({ id: t.id, key: t.key, version: t.version, name: t.name, status: t.status, locked: Boolean(t.lockedAt), base: `${t.productBase.key} v${t.productBase.version}`, views: t.views.map((v) => v.label || v.key) })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  requireStudio();
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  if (form.get("intent") !== "import-mug") return { ok: false, message: "Unknown action" };
  try {
    const res = await importMugPilot({ shop: session.shop, ...mugImportSources() });
    const made = Object.entries(res.created).filter(([, v]) => v).map(([k]) => k);
    return { ok: true, message: made.length ? `Imported the ceramic mug (${made.join(", ")}).` : "The ceramic mug is already imported. Nothing changed.", artworkId: res.artwork.id };
  } catch (err) {
    if (err instanceof StudioImportError) return { ok: false, message: err.message };
    throw err;
  }
};

export default function StudioOverview() {
  const { bases, artworks, templates } = useLoaderData<typeof loader>();
  const newArtworkBase = bases.find((b) => b.status === "active" && b.locked);
  const result = useActionData<typeof action>();
  const nav = useNavigation();
  const importing = nav.state !== "idle" && nav.formData?.get("intent") === "import-mug";

  return (
    <s-page heading="Studio">
      <div className="tt-admin">
        <BrandHeader eyebrow="Typetees Studio · dev" title="Studio" text="Product bases, artworks and mockup templates. Approve an artwork, then render its mockups in the background.">
          {newArtworkBase && (
            <Link className="tt-btn" to={`/app/studio/bases/${newArtworkBase.id}`}>
              New artwork
            </Link>
          )}
          <Link className="tt-btn tt-btn--secondary" to="/app/studio/applications">
            Applications
          </Link>
          <Form method="post">
            <input type="hidden" name="intent" value="import-mug" />
            <button className="tt-btn tt-btn--lime" type="submit" aria-busy={importing ? "true" : undefined} disabled={importing}>
              {importing ? "Importing…" : "Import ceramic mug"}
            </button>
          </Form>
        </BrandHeader>

        {result?.message && (
          <div className={`tt-notice ${result.ok ? "tt-notice--success" : "tt-notice--error"}`} role="status">
            <p>{result.message}</p>
          </div>
        )}

        <section className="tt-card" aria-labelledby="artworks-title">
          <h2 id="artworks-title" className="tt-admin__section-title">Artworks</h2>
          {artworks.length === 0 ? (
            <p className="tt-studio__meta">No artworks yet. Import the ceramic mug to start.</p>
          ) : (
            <div className="tt-table-wrap">
              <table className="tt-table">
                <thead>
                  <tr>
                    <th scope="col">Artwork</th>
                    <th scope="col">Version</th>
                    <th scope="col">Product base</th>
                    <th scope="col">Status</th>
                    <th scope="col">Mockups</th>
                  </tr>
                </thead>
                <tbody>
                  {artworks.flatMap((a) =>
                    a.versions.map((v, i) => (
                      <tr key={v.id}>
                        <td>{i === 0 ? <Link to={`/app/studio/artworks/${a.id}`}><strong>{a.title}</strong></Link> : null}</td>
                        <td>v{v.version}</td>
                        <td>{v.base}</td>
                        <td><StudioBadge status={v.status} locked={v.locked} /></td>
                        <td>{v.mockups}</td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="tt-admin__grid">
          <section className="tt-card" aria-labelledby="bases-title">
            <h2 id="bases-title" className="tt-admin__section-title">Product bases</h2>
            {bases.length === 0 ? (
              <p className="tt-studio__meta">None yet.</p>
            ) : (
              <ul className="tt-admin__list">
                {bases.map((b) => (
                  <li key={b.id}>
                    <span>
                      <Link to={`/app/studio/bases/${b.id}`}><strong>{b.name}</strong></Link> <span className="tt-studio__meta">{b.key} v{b.version} · {b.category}</span>
                      <br />
                      <span className="tt-studio__meta">{b.variants.join(", ")} · {b.areas.join("; ")}</span>
                      <br />
                      <Link to={`/app/studio/bases/${b.id}`}>Design spec and new artwork</Link>
                    </span>
                    <StudioBadge status={b.status} locked={b.locked} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="tt-card" aria-labelledby="templates-title">
            <h2 id="templates-title" className="tt-admin__section-title">Mockup templates</h2>
            {templates.length === 0 ? (
              <p className="tt-studio__meta">None yet.</p>
            ) : (
              <ul className="tt-admin__list">
                {templates.map((t) => (
                  <li key={t.id}>
                    <span>
                      <strong>{t.name}</strong> <span className="tt-studio__meta">{t.key} v{t.version} · for {t.base}</span>
                      <br />
                      <span className="tt-studio__meta">{t.views.length} views: {t.views.join(", ")}</span>
                    </span>
                    <StudioBadge status={t.status} locked={t.locked} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
