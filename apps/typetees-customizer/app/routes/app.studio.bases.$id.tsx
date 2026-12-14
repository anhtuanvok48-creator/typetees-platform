// Typetees Studio product base (dev only, behind STUDIO_ENABLED): the design
// spec for the base (download as Markdown plus a layout guide PNG, for
// designing by hand or with an AI image model) and the New artwork upload.
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, Link, redirect, useActionData, useLoaderData, useNavigation } from "react-router";
import { useState } from "react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { BrandHeader, StudioBadge } from "../components/brand";
import {
  ARTWORK_TYPES,
  ArtworkVersionError,
  createArtwork,
  designSpecInput,
  MAX_MASTER_BYTES,
  profilesForBase,
  requireStudio,
} from "../models/studio-admin.server";
import { staffActor } from "../models/studio-applications.server";
import { areaNumbers, designGuideSvg, designSpecMarkdown, specFileName } from "../studio/design-spec";
import db from "../db.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  requireStudio();
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const profileKey = url.searchParams.get("profile") || null;
  let input;
  try {
    input = await designSpecInput(session.shop, params.id ?? "", profileKey);
  } catch (err) {
    if (err instanceof ArtworkVersionError) input = await designSpecInput(session.shop, params.id ?? "", null);
    else throw err;
  }
  if (!input) throw new Response("Product base not found", { status: 404 });
  const base = await db.productBase.findFirstOrThrow({ where: { shop: session.shop, id: params.id }, select: { id: true, status: true, lockedAt: true } });
  const profiles = await profilesForBase(session.shop, input.areas.map((a) => a.areaKey));
  const artworks = await db.artwork.findMany({
    where: { shop: session.shop, versions: { some: { productBaseId: base.id } } },
    orderBy: { createdAt: "desc" },
    select: { id: true, key: true, title: true, status: true },
  });
  return {
    base: { id: base.id, ...input.base, status: base.status, locked: Boolean(base.lockedAt) },
    profileKey: input.profile?.key ?? null,
    profiles: profiles.map((p) => ({ key: p.key, version: p.version, name: p.name, zones: p.zones.map((z) => z.key) })),
    areas: input.areas.map((a) => ({ areaKey: a.areaKey, label: a.label, ...areaNumbers(a) })),
    markdown: designSpecMarkdown(input),
    guideSvg: designGuideSvg(input),
    files: { md: specFileName(input, "md"), png: specFileName(input, "png") },
    artworks,
    types: [...ARTWORK_TYPES],
  };
};

type ActionResult = { ok: boolean; message: string };

export const action = async ({ request, params }: ActionFunctionArgs): Promise<ActionResult> => {
  requireStudio();
  const auth = await authenticate.admin(request);
  const shop = auth.session.shop;
  const base = await db.productBase.findFirst({ where: { shop, id: params.id ?? "" }, include: { productionTemplates: true } });
  if (!base) return { ok: false, message: "Product base not found." };
  if (Number(request.headers.get("content-length") ?? 0) > MAX_MASTER_BYTES + 1024 * 1024) return { ok: false, message: "The upload is too large." };
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return { ok: false, message: "The upload could not be read. Try again." };
  }
  if (form.get("intent") !== "new-artwork") return { ok: false, message: "Unknown action" };
  const masters: Record<string, Buffer> = {};
  for (const [k, v] of form.entries()) {
    if (k.startsWith("master.") && v instanceof File && v.size > 0) masters[k.slice(7)] = Buffer.from(await v.arrayBuffer());
  }
  const actor = staffActor(auth as never);
  try {
    const artwork = await createArtwork(shop, {
      title: String(form.get("title") ?? ""),
      key: String(form.get("key") ?? "").trim() || undefined,
      baseKey: base.key,
      profileKey: String(form.get("profile") ?? "") || null,
      artworkType: String(form.get("type") ?? "") || undefined,
      masters,
      notes: String(form.get("notes") ?? ""),
      createdBy: `staff ${actor.staffName ?? actor.staffUserId ?? ""}`.trim(),
    });
    return redirect(`/app/studio/artworks/${artwork.id}`) as never;
  } catch (err) {
    if (err instanceof ArtworkVersionError) return { ok: false, message: err.message };
    throw err;
  }
};

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Rasterizes the guide SVG at its full pixel size in the browser. */
async function svgToPng(svg: string): Promise<Blob> {
  const img = new Image();
  const src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Could not draw the guide."));
      img.src = src;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext("2d")!.drawImage(img, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not export the guide."))), "image/png"));
  } finally {
    URL.revokeObjectURL(src);
  }
}

export default function StudioBase() {
  const { base, profileKey, profiles, areas, markdown, guideSvg, files, artworks, types } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const nav = useNavigation();
  const creating = nav.state !== "idle" && nav.formData?.get("intent") === "new-artwork";
  const [pngBusy, setPngBusy] = useState(false);
  const usable = base.status === "active" && base.locked;

  return (
    <s-page heading={base.name}>
      <div className="tt-admin">
        <BrandHeader eyebrow="Typetees Studio · product base" title={base.name} text={`${base.key} v${base.version} · ${base.category} · ${base.supplier} ${base.supplierProductId}`}>
          <Link className="tt-btn tt-btn--secondary" to="/app/studio">All of Studio</Link>
        </BrandHeader>

        {result?.message && (
          <div className={`tt-notice ${result.ok ? "tt-notice--success" : "tt-notice--error"}`} role="status">
            <p>{result.message}</p>
          </div>
        )}

        <section className="tt-card" aria-labelledby="spec-title">
          <h2 id="spec-title" className="tt-admin__section-title">Design spec</h2>
          <p className="tt-studio__meta">
            Everything an artwork for this product must respect. Download both files and give them to the designer or the AI image model
            (Nano Banana: aspect ratio {areas[0]?.ai.name ?? "as the area"}, 4K, the guide as layout reference).
          </p>
          <Form method="get" className="tt-studio__form">
            <div className="tt-field">
              <label className="tt-label" htmlFor="spec-profile">Personalization</label>
              <select className="tt-select" id="spec-profile" name="profile" defaultValue={profileKey ?? ""} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
                <option value="">None (artwork prints as it is)</option>
                {profiles.map((p) => (
                  <option key={p.key} value={p.key}>{p.name} ({p.zones.join(", ")})</option>
                ))}
              </select>
            </div>
          </Form>
          <div className="tt-studio__guide" role="img" aria-label="Layout guide: safe margin, handle seam and personalization boxes" dangerouslySetInnerHTML={{ __html: guideSvg }} />
          <div className="tt-studio__buttons">
            <button className="tt-btn" type="button" onClick={() => download(files.md, new Blob([markdown], { type: "text/markdown" }))}>
              Download spec (.md)
            </button>
            <button
              className="tt-btn tt-btn--secondary"
              type="button"
              disabled={pngBusy}
              aria-busy={pngBusy ? "true" : undefined}
              onClick={async () => {
                setPngBusy(true);
                try {
                  download(files.png, await svgToPng(guideSvg));
                } finally {
                  setPngBusy(false);
                }
              }}
            >
              Download guide (.png)
            </button>
          </div>
          <details>
            <summary className="tt-label">Read the spec</summary>
            <pre className="tt-studio__spec">{markdown}</pre>
          </details>
        </section>

        <section className="tt-card" aria-labelledby="new-artwork-title">
          <h2 id="new-artwork-title" className="tt-admin__section-title">New artwork</h2>
          {!usable ? (
            <p className="tt-studio__meta">This product base isn&apos;t active and locked, so artworks can&apos;t be made for it.</p>
          ) : (
            <Form method="post" encType="multipart/form-data" className="tt-studio__form">
              <input type="hidden" name="intent" value="new-artwork" />
              <p className="tt-studio__meta">Creates a draft v1. Nothing changes on Shopify. Then approve it, render its mockups and apply it to a product.</p>
              <div className="tt-field">
                <label className="tt-label" htmlFor="artwork-title">Title</label>
                <input className="tt-input" id="artwork-title" name="title" required maxLength={120} placeholder="e.g. Cat Mom Mug" />
              </div>
              <div className="tt-field">
                <label className="tt-label" htmlFor="artwork-profile">Personalization</label>
                <select className="tt-select" id="artwork-profile" name="profile" defaultValue={profileKey ?? ""}>
                  <option value="">None</option>
                  {profiles.map((p) => (
                    <option key={p.key} value={p.key}>{p.name} ({p.zones.join(", ")})</option>
                  ))}
                </select>
              </div>
              {areas.map((a) => (
                <div className="tt-field" key={a.areaKey}>
                  <label className="tt-label" htmlFor={`new-master-${a.areaKey}`}>
                    {a.label} artwork (PNG, JPG or WebP · best {a.px.width}×{a.px.height} px · at least {a.minPx.width}×{a.minPx.height} px · {a.ai.name})
                  </label>
                  <input className="tt-input" id={`new-master-${a.areaKey}`} name={`master.${a.areaKey}`} type="file" accept="image/png,image/jpeg,image/webp" required />
                </div>
              ))}
              <details>
                <summary className="tt-label">More options</summary>
                <div className="tt-field">
                  <label className="tt-label" htmlFor="artwork-key">Key (optional, made from the title)</label>
                  <input className="tt-input" id="artwork-key" name="key" maxLength={60} pattern="[a-z0-9]+(-[a-z0-9]+)*" />
                </div>
                <div className="tt-field">
                  <label className="tt-label" htmlFor="artwork-type">Artwork type</label>
                  <select className="tt-select" id="artwork-type" name="type" defaultValue="panel_set">
                    {types.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <div className="tt-field">
                  <label className="tt-label" htmlFor="artwork-notes">Notes</label>
                  <textarea className="tt-input" id="artwork-notes" name="notes" maxLength={500} rows={2} />
                </div>
              </details>
              <div>
                <button className="tt-btn" type="submit" disabled={creating} aria-busy={creating ? "true" : undefined}>
                  {creating ? "Uploading…" : "Create draft artwork"}
                </button>
              </div>
            </Form>
          )}
        </section>

        <section className="tt-card" aria-labelledby="base-artworks-title">
          <h2 id="base-artworks-title" className="tt-admin__section-title">Artworks on this base</h2>
          {artworks.length === 0 ? (
            <p className="tt-studio__meta">None yet.</p>
          ) : (
            <ul className="tt-admin__list">
              {artworks.map((a) => (
                <li key={a.id}>
                  <Link to={`/app/studio/artworks/${a.id}`}><strong>{a.title}</strong></Link> <span className="tt-studio__meta">{a.key}</span>
                  {a.status !== "active" && <StudioBadge status={a.status} />}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
