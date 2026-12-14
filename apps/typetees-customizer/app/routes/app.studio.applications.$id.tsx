// Typetees Studio: one application (Milestone 6). Preview of the prepared
// changes and the confirm button, live S1–S8 steps, history, and the actions
// the server allows in the current state. Every action is enforced on the
// server (guards in the models); the buttons are a convenience.
import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, Link, redirect, useActionData, useLoaderData, useNavigation, useRevalidator } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { BrandHeader, StudioBadge } from "../components/brand";
import { signedFileUrl } from "../services/signing.server";
import { requireStudio } from "../models/studio-admin.server";
import { ApplicationError, applicationDetail, confirmApplication, isTerminal, prepareApplication, staffActor, type ApplyPayload, type Selection } from "../models/studio-applications.server";
import {
  acceptShopifyChanges,
  detachApplication,
  discardDraft,
  overwriteShopifyChanges,
  restorePreview,
  restoreProductData,
  reuploadOriginalImage,
} from "../models/studio-application-ops.server";
import { studioGql } from "../studio/shopify/admin.server";
import { studioWriteRefusal } from "../studio/shopify/guard.server";

const STEPS = [
  ["S1", "Re-validate"],
  ["S2", "Drift + SKU check"],
  ["S4", "Product (DRAFT)"],
  ["S3", "Append mockups"],
  ["S5", "Customizer template"],
  ["S6", "Metafields"],
  ["S7", "Tag"],
  ["S8", "Verify"],
] as const;

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  requireStudio();
  const { session, admin } = await authenticate.admin(request);
  const detail = await applicationDetail(session.shop, params.id ?? "");
  if (!detail) throw new Response("Application not found", { status: 404 });
  const { app, job } = detail;
  const payload = app.preparedPayload as unknown as ApplyPayload | null;
  const sel = app.selection as unknown as Selection;

  // Steps of the latest run.
  const confirmed = app.events.find((e) => e.action === "confirmed");
  const runId = (confirmed?.details as { runId?: string } | null)?.runId;
  const steps = STEPS.map(([step, label]) => {
    const evs = runId ? app.events.filter((e) => e.dedupeKey?.startsWith(`run:${runId}:${step}:`) || (e.step === step && e.createdAt >= confirmed!.createdAt)) : [];
    const state = evs.some((e) => e.result === "ok") ? "ok" : evs.some((e) => e.result === "failed" || e.result === "conflict") ? "failed" : evs.length ? "started" : "pending";
    return { step, label, state };
  });

  // SKUs already on the product after the last verified apply ("Kept" in the preview, not "New").
  const lastVerified = app.events.find((e) => e.step === "S8" && e.result === "ok");
  const appliedSkus = new Set(((lastVerified?.details as { snapshot?: { variants?: { sku: string | null }[] } } | null)?.snapshot?.variants ?? []).map((v) => v.sku));

  // Restore plan (adopted, read only) when the person asked for it.
  const url = new URL(request.url);
  let restore = null as null | { restore: { field: string; current: string; backup: string }[]; notRestored: { field: string; why: string }[]; notBackedUp: string[]; studioImagesLeft: number; missing: { id: string; alt: string | null }[]; error?: string };
  if (url.searchParams.get("restore") === "1" && app.mode === "adopted") {
    try {
      const { plan } = await restorePreview(session.shop, app.id, studioGql(session.shop, admin.graphql as never));
      const s = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
      restore = {
        restore: plan.restore.map((r) => ({ field: r.field, current: s(r.current), backup: s(r.backup) })),
        notRestored: plan.notRestored.map((r) => ({ field: r.field, why: r.why })),
        notBackedUp: plan.notBackedUp,
        studioImagesLeft: plan.studioImagesLeft.length,
        missing: plan.missingOriginalImages.map((m) => ({ id: m.id, alt: m.alt })),
      };
    } catch (err) {
      restore = { restore: [], notRestored: [], notBackedUp: [], studioImagesLeft: 0, missing: [], error: (err as Error).message };
    }
  }

  const latestApproved = await db.artworkVersion.findFirst({ where: { artworkId: app.artworkId, status: "approved", lockedAt: { not: null }, productBase: { key: app.productBaseKey } }, orderBy: { version: "desc" }, select: { id: true, version: true } });
  const productNumeric = app.shopifyProductId?.split("/").pop();
  return {
    writeRefusal: studioWriteRefusal(session.shop),
    adminUrl: productNumeric ? `https://admin.shopify.com/store/${session.shop.replace(".myshopify.com", "")}/products/${productNumeric}` : null,
    app: {
      id: app.id,
      mode: app.mode,
      status: app.status,
      terminal: isTerminal(app.status),
      artwork: app.artwork.title,
      base: app.productBaseKey,
      productId: app.shopifyProductId,
      handle: app.shopifyHandle,
      current: app.currentVersion?.version ?? null,
      previous: app.previousVersion ? { id: app.previousVersion.id, version: app.previousVersion.version } : null,
      prepared: app.preparedVersion?.version ?? null,
      preparedHash: app.preparedHash,
      lastAppliedHash: app.lastAppliedHash,
      upToDate: Boolean(app.preparedHash && app.preparedHash === app.lastAppliedHash),
      lastError: app.lastError,
      backup: Boolean(app.adoptionBackupFileId),
      appliedAt: app.appliedAt?.toISOString() ?? null,
      selection: sel,
    },
    latestApproved: latestApproved && latestApproved.version !== app.currentVersion?.version ? latestApproved : null,
    job: job ? { status: job.status, attempts: job.attempts, maxAttempts: job.maxAttempts } : null,
    payload: payload
      ? {
          title: payload.product.title ?? null,
          handle: payload.product.handle ?? null,
          optionName: payload.product.optionName,
          variants: payload.variants.map((v) => ({ key: v.key, option: v.optionValue, sku: v.sku, price: v.price, cost: v.cost, kept: Boolean(v.variantGid) || appliedSkus.has(v.sku) })),
          media: payload.media.map((m) => ({ id: m.mockupId, alt: m.alt, url: signedFileUrl(m.fileId, 3600) })),
          storefront: { areas: payload.customizer.areas.map((a) => `${a.label} ${a.widthIn}×${a.heightIn} in`), zones: payload.customizer.zones.length, requireDesign: payload.customizer.requireDesign },
        }
      : null,
    steps,
    restore,
    events: app.events.map((e) => ({
      id: e.id,
      at: e.createdAt.toISOString(),
      action: e.action,
      step: e.step,
      result: e.result,
      actor: (e.actor as { type?: string; staffUserId?: string }).type + ((e.actor as { staffUserId?: string }).staffUserId ? ` ${(e.actor as { staffUserId?: string }).staffUserId}` : ""),
      version: e.artworkVersion,
      error: (e.error as { message?: string } | null)?.message ?? null,
    })),
  };
};

type ActionResult = { ok: boolean; message: string };

export const action = async ({ request, params }: ActionFunctionArgs): Promise<ActionResult | Response> => {
  requireStudio();
  const auth = await authenticate.admin(request);
  const { session, admin } = auth;
  const shop = session.shop;
  const id = params.id ?? "";
  const actor = staffActor(auth as never);
  const gql = studioGql(shop, admin.graphql as never);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const typed = String(form.get("typed") ?? "");
  try {
    switch (intent) {
      case "confirm": {
        const app = await db.productApplication.findFirst({ where: { id, shop } });
        if (app?.mode === "adopted" && !app.lastAppliedHash && typed.trim() !== "ADOPT") return { ok: false, message: "Type ADOPT to confirm adopting this product." };
        await confirmApplication(shop, actor, id, String(form.get("hash") ?? ""), gql);
        return { ok: true, message: "Queued. The steps below update as the job runs." };
      }
      case "reprepare":
      case "revert": {
        const app = await db.productApplication.findFirst({ where: { id, shop } });
        if (!app) return { ok: false, message: "Application not found." };
        const sel = app.selection as unknown as Selection;
        const versionId = intent === "revert" ? app.previousVersionId : String(form.get("versionId") || sel.artworkVersionId);
        if (!versionId) return { ok: false, message: "There is no previous version to revert to." };
        const res = await prepareApplication(shop, actor, { ...sel, artworkVersionId: versionId }, gql, { applicationId: app.id });
        return res.validation.errors.length ? { ok: false, message: res.validation.errors.join(" ") } : { ok: true, message: "Prepared. Review the preview, then confirm." };
      }
      case "accept":
        await acceptShopifyChanges(shop, actor, id, gql);
        return { ok: true, message: "Accepted the Shopify changes. Studio keeps managing the product." };
      case "overwrite":
        await overwriteShopifyChanges(shop, actor, id, gql, typed);
        return { ok: true, message: "The next apply may overwrite the Shopify changes. Confirm the apply when ready." };
      case "detach":
        if (typed.trim() !== "DETACH") return { ok: false, message: "Type DETACH to confirm." };
        await detachApplication(shop, actor, id);
        return { ok: true, message: "Detached. Nothing was changed on Shopify." };
      case "discard":
        await discardDraft(shop, actor, id, gql, typed);
        return { ok: true, message: "The draft product was deleted from Shopify." };
      case "restore":
        await restoreProductData(shop, actor, id, gql, typed);
        return redirect(`/app/studio/applications/${id}`);
      case "reupload":
        await reuploadOriginalImage(shop, actor, id, String(form.get("mediaId") ?? ""), gql);
        return { ok: true, message: "The original image was uploaded again (new media id, same pixels)." };
      default:
        return { ok: false, message: "Unknown action." };
    }
  } catch (err) {
    if (err instanceof ApplicationError) return { ok: false, message: err.message };
    if (err instanceof Error && /refused|not allowed/i.test(err.message)) return { ok: false, message: err.message };
    throw err;
  }
};

function Typed({ label, word, name = "typed" }: { label: string; word: string; name?: string }) {
  return (
    <div className="tt-field">
      <label className="tt-label" htmlFor={`${name}-${word}`}>{label}</label>
      <input id={`${name}-${word}`} name={name} className="tt-input" autoComplete="off" required placeholder={word} />
    </div>
  );
}

export default function ApplicationDetail() {
  const { app, payload, steps, events, job, restore, latestApproved, writeRefusal, adminUrl } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>() as ActionResult | undefined;
  const nav = useNavigation();
  const revalidator = useRevalidator();
  const busy = nav.state !== "idle";
  const canConfirm = !writeRefusal && ["prepared", "failed"].includes(app.status) && app.preparedHash && !app.upToDate;
  const adoptingFirst = app.mode === "adopted" && !app.lastAppliedHash;

  useEffect(() => {
    if (app.status !== "applying") return;
    const t = setInterval(() => revalidator.state === "idle" && revalidator.revalidate(), 2500);
    return () => clearInterval(t);
  }, [app.status, revalidator]);

  return (
    <s-page heading={`${app.artwork} application`}>
      <div className="tt-admin">
        <BrandHeader eyebrow="Typetees Studio · dev" title={app.artwork} text={`${app.base} · ${app.handle ?? "product not created yet"}`}>
          <StudioBadge status={app.mode} />
          <StudioBadge status={app.status} />
          <Link className="tt-btn tt-btn--secondary tt-btn--small" to="/app/studio/applications">All applications</Link>
        </BrandHeader>

        {result?.message && (
          <div className={`tt-notice ${result.ok ? "tt-notice--success" : "tt-notice--error"}`} role="status">
            <p>{result.message}</p>
          </div>
        )}
        {writeRefusal && (
          <div className="tt-notice tt-notice--error" role="status"><p>Shopify writes are off: {writeRefusal}</p></div>
        )}
        {app.lastError && app.status !== "applied" && (
          <div className="tt-notice tt-notice--error" role="status"><p>{app.lastError}</p></div>
        )}

        <section className="tt-card" aria-labelledby="state-title">
          <h2 id="state-title" className="tt-admin__section-title">State</h2>
          <p className="tt-studio__meta">
            Applied: {app.current ? `v${app.current}` : "nothing yet"}
            {app.previous ? ` · previous v${app.previous.version}` : ""}
            {app.prepared ? ` · prepared v${app.prepared}` : ""}
            {app.appliedAt ? ` · last applied ${new Date(app.appliedAt).toLocaleString()}` : ""}
            {job ? ` · job ${job.status} (attempt ${job.attempts}/${job.maxAttempts})` : ""}
          </p>
          {adminUrl && <p className="tt-studio__meta"><a href={adminUrl} target="_blank" rel="noreferrer">Open the product in Shopify admin</a></p>}
          <ol className="tt-studio__steps" aria-label="Apply steps">
            {steps.map((s) => (
              <li key={s.step} data-state={s.state}>
                <strong>{s.step} {s.label}</strong>
                <span className="tt-studio__meta">{s.state === "ok" ? "Done" : s.state === "failed" ? "Failed" : s.state === "started" ? "Running" : "Waiting"}</span>
              </li>
            ))}
          </ol>
        </section>

        {payload && (
          <section className="tt-card tt-studio__form" aria-labelledby="preview-title">
            <h2 id="preview-title" className="tt-admin__section-title">Preview of the prepared changes</h2>
            {app.upToDate && <p className="tt-studio__meta">Already applied. Nothing to change.</p>}
            {app.mode === "created" ? (
              <p className="tt-studio__meta">Product: <strong>{payload.title}</strong> · handle {payload.handle} · status DRAFT</p>
            ) : (
              <p className="tt-studio__meta">Adopted product: title, handle, status, prices, variants and existing images are kept. Studio mockups are added after the existing images.</p>
            )}
            <div className="tt-table-wrap">
              <table className="tt-table">
                <thead><tr><th scope="col">{payload.optionName}</th><th scope="col">SKU</th><th scope="col">Price</th><th scope="col">Cost</th></tr></thead>
                <tbody>
                  {payload.variants.map((v) => (
                    <tr key={v.key}>
                      <td>{v.option}</td>
                      <td className="tt-studio__mono">{v.sku} {v.kept ? <span className="tt-badge">Kept</span> : <span className="tt-badge tt-badge--cobalt">New</span>}</td>
                      <td>{v.price ?? "Kept as is"}</td>
                      <td>{v.cost ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="tt-studio__meta">Storefront customizer: {payload.storefront.areas.join(", ")} · {payload.storefront.zones} personalization zone(s){payload.storefront.requireDesign ? " · design required" : ""}</p>
            <div className="tt-studio__gallery" aria-label="Mockups to add, in order">
              {payload.media.map((m) => (
                <figure key={m.id} className="tt-studio__tile">
                  <img src={m.url} alt={m.alt} loading="lazy" />
                  <figcaption>{m.alt}</figcaption>
                </figure>
              ))}
            </div>
            <p className="tt-studio__meta tt-studio__mono">Payload hash {app.preparedHash}</p>
            {canConfirm && (
              <Form method="post" className="tt-studio__actions">
                <input type="hidden" name="intent" value="confirm" />
                <input type="hidden" name="hash" value={app.preparedHash ?? ""} />
                {adoptingFirst && <Typed label="Type ADOPT to back up and adopt this product" word="ADOPT" />}
                <button className="tt-btn" type="submit" disabled={busy} aria-busy={busy ? "true" : undefined}>
                  {app.status === "failed" ? "Retry apply to Shopify" : adoptingFirst ? "Back up and adopt (DRAFT)" : app.mode === "created" && !app.productId ? "Create DRAFT product on Shopify" : "Apply to the DRAFT product"}
                </button>
              </Form>
            )}
          </section>
        )}

        {!app.terminal && (
          <section className="tt-card tt-studio__form" aria-labelledby="actions-title">
            <h2 id="actions-title" className="tt-admin__section-title">Actions</h2>
            <div className="tt-studio__actions">
              {latestApproved && app.status !== "applying" && (
                <Form method="post">
                  <input type="hidden" name="intent" value="reprepare" />
                  <input type="hidden" name="versionId" value={latestApproved.id} />
                  <button className="tt-btn tt-btn--secondary tt-btn--small" type="submit" disabled={busy}>Prepare update to v{latestApproved.version}</button>
                </Form>
              )}
              {app.previous && app.status !== "applying" && (
                <Form method="post">
                  <input type="hidden" name="intent" value="revert" />
                  <button className="tt-btn tt-btn--secondary tt-btn--small" type="submit" disabled={busy}>Prepare revert to v{app.previous.version}</button>
                </Form>
              )}
              <Link className="tt-btn tt-btn--ghost tt-btn--small" to={`/app/studio/applications/new?application=${app.id}&version=${app.selection.artworkVersionId}`}>Change selection</Link>
            </div>

            {app.status === "conflict" && (
              <div className="tt-studio__form">
                <p className="tt-studio__meta"><strong>The product changed in Shopify.</strong> Studio never syncs back. Choose one:</p>
                <div className="tt-studio__actions">
                  <Form method="post">
                    <input type="hidden" name="intent" value="accept" />
                    <button className="tt-btn tt-btn--secondary tt-btn--small" type="submit" disabled={busy}>Accept Shopify changes</button>
                  </Form>
                  <Form method="post">
                    <input type="hidden" name="intent" value="overwrite" />
                    <Typed label="Type OVERWRITE" word="OVERWRITE" />
                    <button className="tt-btn tt-btn--danger tt-btn--small" type="submit" disabled={busy}>Allow overwriting Shopify changes</button>
                  </Form>
                </div>
              </div>
            )}

            {app.mode === "adopted" && app.backup && (
              <div className="tt-studio__form">
                <p className="tt-studio__meta">
                  <strong>Restore product data</strong> puts back the backed-up product fields and metafields, removes the Studio marker and detaches. It never removes images.{" "}
                  <Link to={`?restore=1`}>Show what would be restored</Link>
                </p>
                {restore && (
                  <div className="tt-studio__form">
                    {restore.error ? (
                      <p className="tt-field-error">{restore.error}</p>
                    ) : (
                      <>
                        <div>
                          <p className="tt-label">Will be restored</p>
                          {restore.restore.length ? <ul className="tt-studio__list">{restore.restore.map((r) => <li key={r.field}>{r.field}: <span className="tt-studio__mono">{r.current}</span> → <span className="tt-studio__mono">{r.backup}</span></li>)}</ul> : <p className="tt-studio__meta">Nothing differs.</p>}
                        </div>
                        <div>
                          <p className="tt-label">Will not be restored</p>
                          <ul className="tt-studio__list">
                            {restore.notRestored.map((r) => <li key={r.field}>{r.field}: {r.why}</li>)}
                            <li>{restore.studioImagesLeft} Studio image(s) stay on the product; remove them in Shopify admin if needed.</li>
                          </ul>
                        </div>
                        <div>
                          <p className="tt-label">Not backed up</p>
                          <p className="tt-studio__meta">{restore.notBackedUp.join(", ")}</p>
                        </div>
                        <Form method="post" className="tt-studio__actions">
                          <input type="hidden" name="intent" value="restore" />
                          <Typed label="Type RESTORE" word="RESTORE" />
                          <button className="tt-btn tt-btn--danger tt-btn--small" type="submit" disabled={busy || Boolean(writeRefusal)}>Restore product data</button>
                        </Form>
                        {restore.missing.map((m) => (
                          <Form method="post" key={m.id} className="tt-studio__actions">
                            <input type="hidden" name="intent" value="reupload" />
                            <input type="hidden" name="mediaId" value={m.id} />
                            <span className="tt-studio__meta">Original image “{m.alt ?? m.id}” is no longer on the product.</span>
                            <button className="tt-btn tt-btn--secondary tt-btn--small" type="submit" disabled={busy || Boolean(writeRefusal)}>Re-upload original image</button>
                          </Form>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="tt-studio__actions">
              {app.status !== "applying" && (
                <Form method="post" className="tt-studio__actions">
                  <input type="hidden" name="intent" value="detach" />
                  <Typed label="Type DETACH to stop managing (no Shopify change)" word="DETACH" />
                  <button className="tt-btn tt-btn--secondary tt-btn--small" type="submit" disabled={busy}>Detach</button>
                </Form>
              )}
              {app.mode === "created" && app.productId && app.status !== "applying" && (
                <Form method="post" className="tt-studio__actions">
                  <input type="hidden" name="intent" value="discard" />
                  <Typed label={`Type the handle (${app.handle}) to delete the draft`} word={app.handle ?? ""} />
                  <button className="tt-btn tt-btn--danger tt-btn--small" type="submit" disabled={busy || Boolean(writeRefusal)}>Discard draft product</button>
                </Form>
              )}
            </div>
          </section>
        )}

        <section className="tt-card" aria-labelledby="history-title">
          <h2 id="history-title" className="tt-admin__section-title">History</h2>
          <div className="tt-table-wrap">
            <table className="tt-table">
              <thead><tr><th scope="col">When</th><th scope="col">Action</th><th scope="col">Step</th><th scope="col">Result</th><th scope="col">By</th><th scope="col">Version</th></tr></thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <td className="tt-studio__meta">{new Date(e.at).toLocaleString()}</td>
                    <td>{e.action}{e.error && <div className="tt-admin__error" title={e.error}>{e.error}</div>}</td>
                    <td>{e.step ?? ""}</td>
                    <td><StudioBadge status={e.result === "ok" ? "done" : e.result === "info" ? (e.step ? "started" : "noted") : e.result} /></td>
                    <td className="tt-studio__meta">{e.actor}</td>
                    <td>{e.version ? `v${e.version}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
