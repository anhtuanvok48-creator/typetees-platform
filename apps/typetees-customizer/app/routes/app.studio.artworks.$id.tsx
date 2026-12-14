// Typetees Studio artwork (dev only, behind STUDIO_ENABLED): versions, master,
// approve & lock, render mockups (background job) and the mockup gallery.
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, Link, redirect, useActionData, useLoaderData, useNavigation, useRevalidator } from "react-router";
import { useEffect } from "react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { BrandHeader, StudioBadge } from "../components/brand";
import { signedFileUrl } from "../services/signing.server";
import { approveArtworkVersion, ArtworkVersionError, artworkDetail, createArtworkVersion, MAX_MASTER_BYTES, requireStudio, retryFailedMockups } from "../models/studio-admin.server";
import { staffActor } from "../models/studio-applications.server";
import { MockupRequestError, MockupStorageError, requestMockups } from "../models/studio-mockups.server";
import { SampleInputError } from "../studio/mockup/personalize.server";
import type { PersonalizationZone } from "../customizer/schema";

const LINK_TTL = 60 * 60;
const actorLabel = (a: { staffUserId?: string; staffName?: string }) => `staff ${a.staffName ?? a.staffUserId ?? ""}`.trim();

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  requireStudio();
  const { session } = await authenticate.admin(request);
  const detail = await artworkDetail(session.shop, params.id ?? "");
  if (!detail) throw new Response("Artwork not found", { status: 404 });
  const { artwork, templates, mockups } = detail;
  const url = new URL(request.url);
  const latest = artwork.versions[0];
  const selected = artwork.versions.find((v) => v.id === url.searchParams.get("version")) ?? latest;

  const versionMockups = selected ? mockups.filter((m) => m.artworkVersionId === selected.id) : [];
  versionMockups.sort(
    (a, b) =>
      a.view.sortOrder - b.view.sortOrder ||
      a.sideKey.localeCompare(b.sideKey) ||
      JSON.stringify(a.sampleInputs).localeCompare(JSON.stringify(b.sampleInputs)) ||
      (a.productBaseVariant?.sortOrder ?? 0) - (b.productBaseVariant?.sortOrder ?? 0),
  );
  const counts = { queued: 0, rendering: 0, done: 0, failed: 0 } as Record<string, number>;
  for (const m of versionMockups) counts[m.status] = (counts[m.status] ?? 0) + 1;

  return {
    artwork: { id: artwork.id, key: artwork.key, title: artwork.title },
    versions: artwork.versions.map((v) => ({ id: v.id, version: v.version, status: v.status, locked: Boolean(v.lockedAt) })),
    newVersion: latest
      ? {
          from: latest.version,
          next: latest.version + 1,
          draft: artwork.versions.find((v) => v.status === "draft")?.version ?? null,
          areas: latest.layers.filter((l) => l.role === "master").map((l) => ({ areaKey: l.areaKey, width: l.file.width, height: l.file.height })),
        }
      : null,
    selected: selected
      ? {
          id: selected.id,
          version: selected.version,
          status: selected.status,
          locked: Boolean(selected.lockedAt),
          lockedAt: selected.lockedAt?.toISOString() ?? null,
          base: { key: selected.productBase.key, version: selected.productBase.version, name: selected.productBase.name, locked: Boolean(selected.productBase.lockedAt) },
          variants: selected.productBase.variants.filter((v) => v.enabled).map((v) => v.key),
          masters: selected.layers
            .filter((l) => l.role === "master")
            .map((l) => ({ areaKey: l.areaKey, width: l.file.width, height: l.file.height, bytes: l.file.bytes, sha256: l.file.sha256, url: signedFileUrl(l.file.id, LINK_TTL) })),
          zones: (selected.customizationProfile?.zones ?? []).map((z) => z.definition as unknown as PersonalizationZone),
        }
      : null,
    templates: selected
      ? templates
          .filter((t) => t.productBaseId === selected.productBaseId)
          .map((t) => ({ id: t.id, key: t.key, version: t.version, name: t.name, status: t.status, locked: Boolean(t.lockedAt), views: t.views.map((v) => ({ key: v.key, label: v.label || v.key })) }))
      : [],
    counts,
    mockups: versionMockups.map((m) => ({
      id: m.id,
      status: m.status,
      view: m.view.label || m.view.key,
      side: m.sideKey,
      variant: m.productBaseVariant?.key ?? "",
      sample: Object.values((m.sampleInputs ?? {}) as Record<string, string>).join(" · "),
      error: m.error,
      width: m.width,
      height: m.height,
      sha256: m.file?.sha256 ?? null,
      url: m.status === "done" && m.file ? signedFileUrl(m.file.id, LINK_TTL) : null,
    })),
  };
};

type ActionResult = { ok: boolean; message: string };

export const action = async ({ request, params }: ActionFunctionArgs): Promise<ActionResult> => {
  requireStudio();
  const auth = await authenticate.admin(request);
  const { session } = auth;
  const shop = session.shop;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_MASTER_BYTES + 1024 * 1024) return { ok: false, message: "The upload is too large." };
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return { ok: false, message: "The upload could not be read. Try again." };
  }
  const intent = String(form.get("intent") ?? "");
  const versionId = String(form.get("versionId") ?? "");
  const detail = await artworkDetail(shop, params.id ?? "");
  if (!detail) return { ok: false, message: intent === "new-version" ? "Artwork not found." : "Artwork version not found." };

  if (intent === "new-version") {
    const masters: Record<string, Buffer> = {};
    for (const [k, v] of form.entries()) {
      if (k.startsWith("master.") && v instanceof File && v.size > 0) masters[k.slice(7)] = Buffer.from(await v.arrayBuffer());
    }
    if (!Object.keys(masters).length) return { ok: false, message: "Choose the new print master (PNG)." };
    try {
      const created = await createArtworkVersion(shop, detail.artwork.id, { masters, notes: String(form.get("notes") ?? ""), createdBy: actorLabel(staffActor(auth as never)) });
      return redirect(`/app/studio/artworks/${detail.artwork.id}?version=${created.id}`) as never;
    } catch (err) {
      if (err instanceof ArtworkVersionError) return { ok: false, message: err.message };
      throw err;
    }
  }

  if (!detail.artwork.versions.some((v) => v.id === versionId)) return { ok: false, message: "Artwork version not found." };

  try {
    if (intent === "approve") {
      const res = await approveArtworkVersion(shop, versionId);
      return { ok: true, message: res.changed ? "Version approved and locked. It can't be edited any more." : "This version was already approved." };
    }
    if (intent === "render") {
      const variantKeys = form.getAll("variant").map(String);
      const viewKeys = form.getAll("view").map(String);
      if (!variantKeys.length) return { ok: false, message: "Pick at least one colour." };
      if (!viewKeys.length) return { ok: false, message: "Pick at least one view." };
      const sample: Record<string, string> = {};
      for (const [k, v] of form.entries()) {
        if (k.startsWith("sample.") && String(v).trim()) sample[k.slice(7)] = String(v);
      }
      const res = await requestMockups({ shop, artworkVersionId: versionId, mockupTemplateId: String(form.get("templateId") ?? ""), variantKeys, viewKeys, sample });
      const parts = [
        res.created && `${res.created} new`,
        res.requeued && `${res.requeued} queued again`,
        res.inProgress && `${res.inProgress} already in progress`,
        res.reused && `${res.reused} already rendered (reused)`,
      ].filter(Boolean);
      return { ok: true, message: `${res.rows.length} mockups: ${parts.join(", ")}.${res.jobs.length ? ` ${res.jobs.length} background job${res.jobs.length > 1 ? "s" : ""} started.` : ""}` };
    }
    if (intent === "retry") {
      const res = await retryFailedMockups(shop, versionId);
      return { ok: true, message: res.failed ? `${res.requeued} failed mockups queued again.` : "No failed mockups." };
    }
  } catch (err) {
    if (err instanceof MockupRequestError || err instanceof SampleInputError || err instanceof MockupStorageError) return { ok: false, message: err.message };
    throw err;
  }
  return { ok: false, message: "Unknown action" };
};

export default function StudioArtwork() {
  const { artwork, versions, newVersion, selected, templates, counts, mockups } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const nav = useNavigation();
  const busy = nav.state !== "idle" ? String(nav.formData?.get("intent") ?? "") : "";
  const revalidator = useRevalidator();
  const pending = (counts.queued ?? 0) + (counts.rendering ?? 0);

  // Refresh while mockups render in the background.
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => {
      if (revalidator.state === "idle") revalidator.revalidate();
    }, 3000);
    return () => clearInterval(t);
  }, [pending, revalidator]);

  const canRender = selected?.status === "approved" && selected.locked;

  return (
    <s-page heading={artwork.title}>
      <div className="tt-admin">
        <BrandHeader eyebrow="Typetees Studio · artwork" title={artwork.title} text={`${artwork.key}${selected ? ` · version ${selected.version} for ${selected.base.name}` : ""}`}>
          <Link className="tt-btn tt-btn--secondary" to="/app/studio">All artworks</Link>
        </BrandHeader>

        {result?.message && (
          <div className={`tt-notice ${result.ok ? "tt-notice--success" : "tt-notice--error"}`} role="status">
            <p>{result.message}</p>
          </div>
        )}

        {!selected ? (
          <p className="tt-studio__meta">This artwork has no versions.</p>
        ) : (
          <>
            <div className="tt-admin__grid">
              <section className="tt-card" aria-labelledby="version-title">
                <h2 id="version-title" className="tt-admin__section-title">Version</h2>
                <ul className="tt-admin__list">
                  {versions.map((v) => (
                    <li key={v.id}>
                      {v.id === selected.id ? <strong>v{v.version}</strong> : <Link to={`?version=${v.id}`}>v{v.version}</Link>}
                      <StudioBadge status={v.status} locked={v.locked} />
                    </li>
                  ))}
                </ul>
                <p className="tt-studio__meta">
                  Product base {selected.base.key} v{selected.base.version} · colours {selected.variants.join(", ")}
                  {selected.lockedAt ? ` · locked ${new Date(selected.lockedAt).toLocaleString()}` : ""}
                </p>
                {selected.status === "draft" && (
                  <Form method="post">
                    <input type="hidden" name="intent" value="approve" />
                    <input type="hidden" name="versionId" value={selected.id} />
                    <p className="tt-studio__meta">Approving locks this version: its master files and settings can never change. Mockups and print files use it as it is.</p>
                    <button className="tt-btn" type="submit" disabled={busy === "approve"} aria-busy={busy === "approve" ? "true" : undefined}>
                      Approve and lock v{selected.version}
                    </button>
                  </Form>
                )}
              </section>

              <section className="tt-card" aria-labelledby="master-title">
                <h2 id="master-title" className="tt-admin__section-title">Print master</h2>
                {selected.masters.map((m) => (
                  <div key={m.areaKey}>
                    <img className="tt-studio__master" src={m.url} alt={`Print master for ${m.areaKey}`} />
                    <p className="tt-studio__meta">
                      {m.areaKey} · {m.width}×{m.height} px · {Math.round(m.bytes / 1024)} KB
                    </p>
                    <p className="tt-studio__mono">sha256 {m.sha256}</p>
                  </div>
                ))}
              </section>
            </div>

            {newVersion && (
              <section className="tt-card" aria-labelledby="new-version-title">
                <h2 id="new-version-title" className="tt-admin__section-title">New version</h2>
                {newVersion.draft ? (
                  <p className="tt-studio__meta">v{newVersion.draft} is still a draft. Approve it before creating another version.</p>
                ) : (
                  <Form method="post" encType="multipart/form-data" className="tt-studio__form">
                    <input type="hidden" name="intent" value="new-version" />
                    <p className="tt-studio__meta">
                      Creates draft v{newVersion.next} from v{newVersion.from}: same product base and personalization, new print master. Nothing changes on Shopify.
                      Approve it, render its mockups, then use Prepare update on the product&apos;s application.
                    </p>
                    {newVersion.areas.map((a) => (
                      <div className="tt-field" key={a.areaKey}>
                        <label className="tt-label" htmlFor={`master-${a.areaKey}`}>New {a.areaKey} master (PNG, {a.width}×{a.height} px)</label>
                        <input className="tt-input" id={`master-${a.areaKey}`} name={`master.${a.areaKey}`} type="file" accept="image/png" required={newVersion.areas.length === 1} />
                      </div>
                    ))}
                    <div className="tt-field">
                      <label className="tt-label" htmlFor="version-notes">What changed (optional)</label>
                      <textarea className="tt-input" id="version-notes" name="notes" maxLength={500} rows={2} />
                    </div>
                    <div>
                      <button className="tt-btn" type="submit" disabled={busy === "new-version"} aria-busy={busy === "new-version" ? "true" : undefined}>
                        Create draft v{newVersion.next}
                      </button>
                    </div>
                  </Form>
                )}
              </section>
            )}

            <section className="tt-card" aria-labelledby="render-title">
              <h2 id="render-title" className="tt-admin__section-title">Render mockups</h2>
              {!canRender ? (
                <p className="tt-studio__meta">Approve and lock this version first. Only approved versions can be rendered.</p>
              ) : templates.length === 0 ? (
                <p className="tt-studio__meta">No mockup template for this product base.</p>
              ) : (
                <Form method="post" className="tt-studio__form">
                  <input type="hidden" name="intent" value="render" />
                  <input type="hidden" name="versionId" value={selected.id} />
                  <div className="tt-field">
                    <label className="tt-label" htmlFor="templateId">Mockup template</label>
                    <select className="tt-select" id="templateId" name="templateId">
                      {templates.map((t) => (
                        <option key={t.id} value={t.id} disabled={!(t.status === "active" && t.locked)}>
                          {t.name} v{t.version}{t.status === "active" && t.locked ? "" : ` (${t.status}, not usable)`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <fieldset className="tt-studio__checks">
                    <legend className="tt-label">Colours</legend>
                    {selected.variants.map((v) => (
                      <label key={v}>
                        <input type="checkbox" name="variant" value={v} defaultChecked /> {v}
                      </label>
                    ))}
                  </fieldset>
                  <fieldset className="tt-studio__checks">
                    <legend className="tt-label">Views</legend>
                    {templates[0].views.map((v) => (
                      <label key={v.key}>
                        <input type="checkbox" name="view" value={v.key} defaultChecked /> {v.label}
                      </label>
                    ))}
                  </fieldset>
                  {selected.zones.length > 0 && (
                    <fieldset className="tt-studio__checks">
                      <legend className="tt-label">Sample personalization (optional, leave empty for the plain artwork)</legend>
                      {selected.zones.map((z) => (
                        <div className="tt-field" key={z.id}>
                          <label className="tt-label" htmlFor={`sample-${z.id}`}>{z.label}</label>
                          {z.kind === "choice" ? (
                            <select className="tt-select" id={`sample-${z.id}`} name={`sample.${z.id}`} defaultValue="">
                              <option value="">(none)</option>
                              {z.options.map((o) => <option key={o} value={o}>{o}</option>)}
                            </select>
                          ) : (
                            <input className="tt-input" id={`sample-${z.id}`} name={`sample.${z.id}`} maxLength={z.maxLength} placeholder={z.placeholder} />
                          )}
                        </div>
                      ))}
                    </fieldset>
                  )}
                  <div>
                    <button className="tt-btn" type="submit" disabled={busy === "render"} aria-busy={busy === "render" ? "true" : undefined}>
                      Render mockups
                    </button>
                  </div>
                  <p className="tt-studio__meta">Mockups render in the background, about half a second each. Anything already rendered with the same inputs is reused.</p>
                </Form>
              )}
            </section>

            <section className="tt-card" aria-labelledby="gallery-title">
              <h2 id="gallery-title" className="tt-admin__section-title">
                Mockups · {mockups.length} ({counts.done ?? 0} done{pending ? `, ${pending} in progress` : ""}{counts.failed ? `, ${counts.failed} failed` : ""})
              </h2>
              {counts.failed ? (
                <Form method="post">
                  <input type="hidden" name="intent" value="retry" />
                  <input type="hidden" name="versionId" value={selected.id} />
                  <button className="tt-btn tt-btn--small tt-btn--secondary" type="submit" disabled={busy === "retry"} aria-busy={busy === "retry" ? "true" : undefined}>
                    Retry failed
                  </button>
                </Form>
              ) : null}
              {mockups.length === 0 ? (
                <p className="tt-studio__meta">No mockups for this version yet.</p>
              ) : (
                <div className="tt-studio__gallery">
                  {mockups.map((m) => (
                    <figure className="tt-studio__tile" key={m.id}>
                      {m.url ? (
                        <a href={m.url} target="_blank" rel="noreferrer">
                          <img src={m.url} alt={`${m.view} ${m.side} ${m.variant}${m.sample ? ` with ${m.sample}` : ""}`} loading="lazy" />
                        </a>
                      ) : (
                        <div className="tt-studio__placeholder">{m.status === "failed" ? m.error ?? "Failed" : m.status === "rendering" ? "Rendering…" : "Queued"}</div>
                      )}
                      <figcaption>
                        <strong>{m.view} · {m.side}</strong>
                        <span>{m.variant}{m.sample ? ` · ${m.sample}` : ""}</span>
                        <StudioBadge status={m.status} />
                      </figcaption>
                    </figure>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
