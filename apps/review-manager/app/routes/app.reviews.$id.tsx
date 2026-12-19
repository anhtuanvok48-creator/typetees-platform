import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useEffect, useState } from "react";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { actorFrom } from "../lib/admin-actor.server";
import { decrypt } from "../lib/crypto.server";
import db from "../db.server";
import { auditEmailView, moderate } from "../services/moderation.server";
import { REASON_MAX } from "../lib/moderation-limits";
import { reviewDetail } from "../services/review-queries.server";

// Review detail (spec 4.3) and moderation (spec 4.4). Every action is checked on the server:
// Shopify authenticates the staff member, the transition is enforced in the transaction and by
// database triggers, and each action is written to the audit log with the staff member's id.
export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const review = await reviewDetail(params.id ?? "");
  if (!review) throw new Response("Review not found", { status: 404 });
  return { review, shop: session.shop.replace(/\.myshopify\.com$/, "") };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const ctx = await authenticate.admin(request);
  const actor = actorFrom(ctx as never);
  const form = await request.formData();
  const intent = form.get("intent");
  const id = params.id ?? "";
  if (intent === "reveal_email") {
    if (!actor) return { intent: "reveal_email" as const, ok: false as const, message: "Couldn't identify the staff member." };
    const row = await db.reviewCustomer.findUnique({ where: { reviewId: id }, select: { emailEncrypted: true } });
    if (!row?.emailEncrypted) return { intent: "reveal_email" as const, ok: false as const, message: "No email is stored for this review." };
    await auditEmailView(id, actor);
    return { intent: "reveal_email" as const, ok: true as const, email: decrypt(row.emailEncrypted) };
  }
  const result = await moderate(id, intent, actor, form.get("reason"));
  return { intent: "moderate" as const, ...result };
};

const STATUS_TONE: Record<string, "warning" | "success" | "critical" | "neutral"> = { PENDING: "warning", PUBLISHED: "success", REJECTED: "critical", HIDDEN: "neutral" };
const STATUS_LABEL: Record<string, string> = { PENDING: "Pending", PUBLISHED: "Published", REJECTED: "Rejected", HIDDEN: "Hidden" };
const ACTION_LABEL: Record<string, string> = { submitted: "Submitted", approve: "Approved", reject: "Rejected", hide: "Hidden", restore: "Restored", viewed_email: "Viewed private email", redacted: "Customer data redacted" };

export default function ReviewDetail() {
  const { review: r, shop } = useLoaderData<typeof loader>();
  const mod = useFetcher<typeof action>();
  const reveal = useFetcher<typeof action>();
  const busy = mod.state !== "idle";
  const modResult = mod.data && mod.data.intent === "moderate" ? mod.data : null;
  const revealed = reveal.data && reveal.data.intent === "reveal_email" ? reveal.data : null;

  const [reason, setReason] = useState("");
  const lastDone = modResult && modResult.ok ? modResult.status : null;
  useEffect(() => {
    if (lastDone) setReason("");
  }, [lastDone]);
  const button = (intent: string, label: string, tone?: "critical") => (
    <s-button
      tone={tone}
      variant={intent === "approve" || intent === "restore" ? "primary" : "secondary"}
      disabled={busy || undefined}
      loading={(busy && mod.formData?.get("intent") === intent) || undefined}
      onClick={() => mod.submit({ intent, reason }, { method: "post" })}
    >
      {label}
    </s-button>
  );

  return (
    <s-page heading={`Review by ${r.name}`}>
      <s-link slot="breadcrumb-actions" href="/app/reviews">
        Reviews
      </s-link>
      <s-badge slot="title-metadata" tone={STATUS_TONE[r.status]}>
        {STATUS_LABEL[r.status]}
      </s-badge>
      {modResult && !modResult.ok && <s-banner tone="critical">{modResult.message}</s-banner>}
      {modResult && modResult.ok && <s-banner tone="success">Saved. The review is now {STATUS_LABEL[modResult.status].toLowerCase()}.</s-banner>}
      <s-section heading="Review">
        <s-stack gap="base">
          <s-text type="strong">
            <span aria-label={`${r.rating} out of 5 stars`}>
              {"★".repeat(r.rating)}
              {"☆".repeat(5 - r.rating)}
            </span>{" "}
            {r.rating}/5
          </s-text>
          <s-paragraph>
            <span style={{ whiteSpace: "pre-wrap" }}>{r.content}</span>
          </s-paragraph>
          <s-text color="subdued">
            Submitted {new Date(r.createdAt).toLocaleString()}
            {r.publishedAt ? ` · Published ${new Date(r.publishedAt).toLocaleString()}` : ""}
            {r.verifiedPurchase ? " · Verified purchase" : ""}
          </s-text>
        </s-stack>
      </s-section>
      <s-section heading="Moderation">
        {r.status === "REJECTED" ? (
          <s-paragraph>Rejected reviews stay rejected (spec 2.6). They're never shown or counted in ratings.</s-paragraph>
        ) : (
          <s-stack gap="base">
              {(r.status === "PENDING" || r.status === "PUBLISHED") && (
                <s-text-area label={r.status === "PENDING" ? "Reason for rejecting (optional, internal)" : "Reason for hiding (optional, internal)"} name="reason" maxLength={REASON_MAX} rows={2} value={reason} onInput={(e) => setReason((e.currentTarget as unknown as { value: string }).value)} />
              )}
              <s-stack direction="inline" gap="base">
                {r.status === "PENDING" && button("approve", "Approve and publish")}
                {r.status === "PENDING" && button("reject", "Reject", "critical")}
                {r.status === "PUBLISHED" && button("hide", "Hide from store")}
                {r.status === "HIDDEN" && button("restore", "Restore")}
              </s-stack>
          </s-stack>
        )}
      </s-section>
      <s-section heading="Customer and order">
        <s-stack gap="base">
          <s-text>Shown as: {r.name}</s-text>
          {r.hasEmail ? (
            revealed && revealed.ok ? (
              <s-text>Email: {revealed.email}</s-text>
            ) : (
              <reveal.Form method="post">
                <input type="hidden" name="intent" value="reveal_email" />
                <s-button type="submit" variant="tertiary" loading={reveal.state !== "idle" || undefined}>
                  Show private email (logged)
                </s-button>
              </reveal.Form>
            )
          ) : (
            <s-text color="subdued">No email stored (redacted).</s-text>
          )}
          {revealed && !revealed.ok && <s-text tone="critical">{revealed.message}</s-text>}
          <s-text>
            Product:{" "}
            <s-link href={`https://admin.shopify.com/store/${shop}/products/${r.product.numericId}`} target="_top">
              {r.product.title}
            </s-link>
            {r.product.deleted ? " (deleted)" : ""}
          </s-text>
          <s-text>
            Order:{" "}
            <s-link href={`https://admin.shopify.com/store/${shop}/orders/${r.order.numericId}`} target="_top">
              {r.order.name ?? r.order.numericId}
            </s-link>
          </s-text>
        </s-stack>
      </s-section>
      <s-section heading="History">
        <s-stack gap="small">
          {r.history.map((h) => (
            <s-text key={h.id}>
              {new Date(h.at).toLocaleString()} · {ACTION_LABEL[h.action] ?? h.action} · {h.actorType === "CUSTOMER" ? "Customer" : h.actorType === "ADMIN" ? `Staff ${h.actorId?.replace("shopify-user:", "#") ?? ""}` : "System"}
              {h.reason ? ` · Reason: ${h.reason}` : ""}
            </s-text>
          ))}
        </s-stack>
      </s-section>
    </s-page>
  );
}
