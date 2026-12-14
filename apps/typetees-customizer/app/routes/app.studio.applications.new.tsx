// Typetees Studio: new application (Milestone 6). Pick an approved artwork
// version, a target (create a DRAFT product or adopt a DRAFT product), the
// mockup views and colours, then Prepare. Prepare writes nothing to Shopify;
// the next page shows the preview and the confirm button.
import { useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, Link, redirect, useActionData, useLoaderData, useNavigation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { BrandHeader } from "../components/brand";
import { requireStudio } from "../models/studio-admin.server";
import { ApplicationError, prepareApplication, staffActor, type Selection } from "../models/studio-applications.server";
import { studioGql } from "../studio/shopify/admin.server";

const PLACEHOLDER = /^PILOT-|^TODO|^TBD|^UNVERIFIED/i;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  requireStudio();
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const versions = await db.artworkVersion.findMany({
    where: { artwork: { shop: session.shop }, status: "approved", lockedAt: { not: null } },
    include: { artwork: true, productBase: { include: { variants: { orderBy: { sortOrder: "asc" } } } } },
    orderBy: [{ artworkId: "asc" }, { version: "desc" }],
  });
  const selected = versions.find((v) => v.id === url.searchParams.get("version")) ?? versions[0] ?? null;
  const existing = url.searchParams.get("application")
    ? await db.productApplication.findFirst({ where: { shop: session.shop, id: url.searchParams.get("application")! } })
    : null;
  const templates = selected
    ? await db.mockupTemplate.findMany({ where: { shop: session.shop, productBaseId: selected.productBaseId, status: "active", lockedAt: { not: null } }, include: { views: { orderBy: { sortOrder: "asc" } } } })
    : [];
  const samples = selected
    ? await db.generatedMockup.findMany({ where: { shop: session.shop, artworkVersionId: selected.id, status: "done" }, select: { sampleInputs: true }, distinct: ["inputHash"] })
    : [];
  const sampleSet = [...new Set(samples.map((s) => JSON.stringify(s.sampleInputs ?? {})))];
  const prior = (existing?.selection ?? null) as Selection | null;
  return {
    versions: versions.map((v) => ({ id: v.id, label: `${v.artwork.title} v${v.version} · ${v.productBase.key} v${v.productBase.version}` })),
    selected: selected
      ? {
          id: selected.id,
          artworkTitle: selected.artwork.title,
          baseCategory: selected.productBase.category,
          optionName: (selected.productBase.optionNames as string[])[0] ?? "Color",
          variants: selected.productBase.variants.map((v) => ({ key: v.key, label: (v.optionValues as string[])[0] ?? v.key, code: v.supplierVariantCode, enabled: v.enabled, unverified: PLACEHOLDER.test(v.supplierVariantCode) })),
        }
      : null,
    templates: templates.map((t) => ({ id: t.id, label: `${t.name} (v${t.version})`, views: t.views.map((v) => ({ key: v.key, label: v.label || v.key, gallery: v.usedForGallery })) })),
    samples: sampleSet,
    existing: existing ? { id: existing.id, mode: existing.mode, productId: existing.shopifyProductId } : null,
    prior,
  };
};

type ActionResult = { errors: string[]; warnings: string[] };

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionResult | Response> => {
  requireStudio();
  const auth = await authenticate.admin(request);
  const { session, admin } = auth;
  const form = await request.formData();
  const mode = form.get("mode") === "adopted" ? "adopted" : "created";
  let sample: Record<string, string> = {};
  try {
    sample = JSON.parse(String(form.get("sample") || "{}"));
  } catch {
    return { errors: ["The sample personalization couldn't be read."], warnings: [] };
  }
  const sel: Selection = {
    mode,
    artworkVersionId: String(form.get("artworkVersionId") ?? ""),
    mockupTemplateId: String(form.get("mockupTemplateId") ?? ""),
    viewKeys: form.getAll("viewKeys").map(String),
    variantKeys: form.getAll("variantKeys").map(String),
    sample,
    ...(mode === "created"
      ? { title: String(form.get("title") ?? ""), handle: String(form.get("handle") ?? "").trim().toLowerCase(), price: String(form.get("price") ?? "").trim(), vendor: String(form.get("vendor") ?? ""), productType: String(form.get("productType") ?? "") }
      : { productId: String(form.get("productId") ?? "").trim() }),
  };
  try {
    const res = await prepareApplication(session.shop, staffActor(auth as never), sel, studioGql(session.shop, admin.graphql as never), { applicationId: (form.get("applicationId") as string) || undefined });
    if (res.validation.errors.length) return { errors: res.validation.errors, warnings: res.validation.warnings };
    return redirect(`/app/studio/applications/${res.application.id}`);
  } catch (err) {
    if (err instanceof ApplicationError) return { errors: [err.message], warnings: [] };
    throw err;
  }
};

export default function NewApplication() {
  const { versions, selected, templates, samples, existing, prior } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>() as ActionResult | undefined;
  const nav = useNavigation();
  const shopify = useAppBridge();
  const busy = nav.state !== "idle";
  const [mode, setMode] = useState<"created" | "adopted">(existing?.mode === "adopted" || prior?.mode === "adopted" ? "adopted" : "created");
  const [productId, setProductId] = useState(existing?.productId ?? prior?.productId ?? "");
  const [templateId, setTemplateId] = useState(prior?.mockupTemplateId ?? templates[0]?.id ?? "");
  const template = templates.find((t) => t.id === templateId) ?? templates[0];
  const pick = async () => {
    const picked = (await shopify.resourcePicker({ type: "product", action: "select" }))?.[0];
    if (picked) setProductId(picked.id);
  };
  const defaultVariants = prior?.variantKeys ?? selected?.variants.filter((v) => v.enabled && !v.unverified).map((v) => v.key) ?? [];
  const defaultViews = prior?.viewKeys ?? template?.views.filter((v) => v.gallery).map((v) => v.key) ?? [];

  return (
    <s-page heading="New application">
      <div className="tt-admin">
        <BrandHeader eyebrow="Typetees Studio · dev" title="Apply an artwork" text="Prepare writes nothing to Shopify. You'll see a preview and confirm on the next page.">
          <Link className="tt-btn tt-btn--secondary" to="/app/studio/applications">
            All applications
          </Link>
        </BrandHeader>

        {result?.errors?.length ? (
          <div className="tt-notice tt-notice--error" role="alert">
            <p><strong>Can&apos;t prepare yet:</strong></p>
            <ul className="tt-studio__list">{result.errors.map((e) => <li key={e}>{e}</li>)}</ul>
          </div>
        ) : null}

        {versions.length === 0 || !selected ? (
          <section className="tt-card">
            <p className="tt-studio__meta">No approved artwork versions yet. Approve one on its artwork page first.</p>
          </section>
        ) : (
          <>
            <section className="tt-card" aria-labelledby="version-title">
              <h2 id="version-title" className="tt-admin__section-title">Artwork version</h2>
              <Form method="get" className="tt-studio__actions">
                {existing && <input type="hidden" name="application" value={existing.id} />}
                <div className="tt-field">
                  <label className="tt-label" htmlFor="version">Approved version</label>
                  <select id="version" name="version" className="tt-select" defaultValue={selected.id}>
                    {versions.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                  </select>
                </div>
                <button className="tt-btn tt-btn--secondary tt-btn--small" type="submit">Use this version</button>
              </Form>
            </section>

            <Form method="post" className="tt-studio__form">
              <input type="hidden" name="artworkVersionId" value={selected.id} />
              {existing && <input type="hidden" name="applicationId" value={existing.id} />}

              <section className="tt-card tt-studio__form" aria-labelledby="target-title">
                <h2 id="target-title" className="tt-admin__section-title">Target</h2>
                <fieldset className="tt-studio__checks" disabled={Boolean(existing)}>
                  <legend className="tt-label">Shopify product</legend>
                  <label><input type="radio" name="mode" value="created" checked={mode === "created"} onChange={() => setMode("created")} /> Create a new DRAFT product</label>
                  <label><input type="radio" name="mode" value="adopted" checked={mode === "adopted"} onChange={() => setMode("adopted")} /> Adopt an existing DRAFT product</label>
                </fieldset>
                {existing && <input type="hidden" name="mode" value={mode} />}

                {mode === "created" ? (
                  <div className="tt-admin__grid">
                    <div className="tt-field">
                      <label className="tt-label" htmlFor="title">Product title</label>
                      <input id="title" name="title" className="tt-input" required defaultValue={prior?.title ?? `${selected.artworkTitle}`} />
                    </div>
                    <div className="tt-field">
                      <label className="tt-label" htmlFor="handle">Handle</label>
                      <input id="handle" name="handle" className="tt-input" required pattern="[a-z0-9]+(-[a-z0-9]+)*" defaultValue={prior?.handle ?? ""} aria-describedby="handle-help" />
                      <p id="handle-help" className="tt-studio__meta">Lowercase letters, digits and dashes. Must be free in the store.</p>
                    </div>
                    <div className="tt-field">
                      <label className="tt-label" htmlFor="price">Price (store currency)</label>
                      <input id="price" name="price" className="tt-input" required inputMode="decimal" defaultValue={prior?.price ?? ""} aria-describedby="price-help" />
                      <p id="price-help" className="tt-studio__meta">Sent as is; no currency conversion.</p>
                    </div>
                    <div className="tt-field">
                      <label className="tt-label" htmlFor="productType">Product type</label>
                      <input id="productType" name="productType" className="tt-input" defaultValue={prior?.productType ?? selected.baseCategory} />
                    </div>
                  </div>
                ) : (
                  <div className="tt-studio__actions">
                    <div className="tt-field">
                      <label className="tt-label" htmlFor="productId">Product to adopt</label>
                      <input id="productId" name="productId" className="tt-input" required value={productId} onChange={(e) => setProductId(e.currentTarget.value)} placeholder="gid://shopify/Product/…" readOnly={Boolean(existing?.productId)} />
                    </div>
                    {!existing?.productId && <button type="button" className="tt-btn tt-btn--secondary tt-btn--small" onClick={pick}>Pick product</button>}
                    <p className="tt-studio__meta">Adoption runs the pre-adoption check (status, variants, SKUs, images, orders) and backs up the product before the first write. Prices and existing images are kept.</p>
                  </div>
                )}
              </section>

              <section className="tt-card tt-studio__form" aria-labelledby="variants-title">
                <h2 id="variants-title" className="tt-admin__section-title">Colours ({selected.optionName})</h2>
                <fieldset className="tt-studio__checks">
                  <legend className="tt-label">Variants</legend>
                  {selected.variants.map((v) => (
                    <label key={v.key}>
                      <input type="checkbox" name="variantKeys" value={v.key} defaultChecked={defaultVariants.includes(v.key)} disabled={!v.enabled || v.unverified} />
                      {v.label} <span className="tt-studio__meta">({v.code}{v.unverified ? ", unverified supplier code" : ""}{!v.enabled ? ", disabled" : ""})</span>
                    </label>
                  ))}
                </fieldset>
              </section>

              <section className="tt-card tt-studio__form" aria-labelledby="mockups-title">
                <h2 id="mockups-title" className="tt-admin__section-title">Mockups</h2>
                {templates.length === 0 ? (
                  <p className="tt-studio__meta">No active mockup template for this product base.</p>
                ) : (
                  <>
                    <div className="tt-field">
                      <label className="tt-label" htmlFor="mockupTemplateId">Mockup template</label>
                      <select id="mockupTemplateId" name="mockupTemplateId" className="tt-select" value={template?.id} onChange={(e) => setTemplateId(e.currentTarget.value)}>
                        {templates.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                      </select>
                    </div>
                    <fieldset className="tt-studio__checks" key={template?.id}>
                      <legend className="tt-label">Views for the gallery</legend>
                      {template?.views.map((v) => (
                        <label key={v.key}>
                          <input type="checkbox" name="viewKeys" value={v.key} defaultChecked={defaultViews.includes(v.key)} /> {v.label}
                        </label>
                      ))}
                    </fieldset>
                    <div className="tt-field">
                      <label className="tt-label" htmlFor="sample">Sample personalization</label>
                      <select id="sample" name="sample" className="tt-select" defaultValue={JSON.stringify(prior?.sample ?? {})}>
                        {(samples.length ? samples : ["{}"]).map((s) => <option key={s} value={s}>{s === "{}" ? "None (blank)" : Object.values(JSON.parse(s)).join(" · ")}</option>)}
                      </select>
                      <p className="tt-studio__meta">Mockups must already be rendered for every chosen view × colour with this sample.</p>
                    </div>
                  </>
                )}
              </section>

              <div className="tt-studio__actions">
                <button className="tt-btn" type="submit" disabled={busy || templates.length === 0} aria-busy={busy ? "true" : undefined}>
                  {busy ? "Preparing…" : "Prepare preview"}
                </button>
                <span className="tt-studio__meta">Nothing is sent to Shopify yet.</span>
              </div>
            </Form>
          </>
        )}
      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
