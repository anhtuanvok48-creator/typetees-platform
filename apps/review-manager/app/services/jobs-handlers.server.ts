import type { Job } from "@prisma/client";
import { adminGraphqlFor } from "./admin-client.server";
import { ShopifyError } from "./shopify-admin.server";
import { fetchOrderById } from "./shopify-orders.server";
import { fetchAllProducts, fetchProductById } from "./shopify-products.server";
import { markProductDeleted, upsertOrder, upsertProduct } from "./sync.server";
import { markEvents } from "./webhooks.server";
import { rebuildAllRatingSummaries, rebuildRatingSummary } from "./rating-summary.server";
import db from "../db.server";
import { log } from "./logger.server";
import { decrypt } from "../lib/crypto.server";
import { EmailDeliveryError, emailTransport, type EmailMessage } from "./email/transport.server";

export class PermanentJobError extends Error {}

function gidFrom(payload: unknown, key: string): string {
  const v = (payload as Record<string, unknown> | null)?.[key];
  if (typeof v !== "string" || !v.startsWith("gid://shopify/")) throw new PermanentJobError(`job payload has no ${key}`);
  return v;
}

/** Shopify errors that retrying won't fix stop the job at once; outages are retried. */
function rethrow(err: unknown): never {
  if (err instanceof ShopifyError && err.kind !== "unavailable") {
    log.error("shopify.permission_or_data_problem", { kind: err.kind, message: err.message });
    throw new PermanentJobError(`${err.kind}: ${err.message}`);
  }
  throw err;
}

export async function runJob(job: Job) {
  const started = job.lockedAt ?? new Date();
  switch (job.type) {
    case "sync_order": {
      const orderId = gidFrom(job.payload, "orderId");
      const graphql = await adminGraphqlFor(job.shop).catch(rethrow);
      const order = await fetchOrderById(graphql, orderId).catch(rethrow);
      if (order) await upsertOrder(order);
      else log.warn("sync.order_not_found", { orderId });
      await markEvents({ subjectId: orderId, before: started }, "PROCESSED");
      return;
    }
    case "sync_product": {
      const productId = gidFrom(job.payload, "productId");
      const graphql = await adminGraphqlFor(job.shop).catch(rethrow);
      const product = await fetchProductById(graphql, productId).catch(rethrow);
      if (product) await upsertProduct(product);
      else await markProductDeleted(productId);
      await markEvents({ subjectId: productId, before: started }, "PROCESSED");
      return;
    }
    case "backfill_products": {
      const graphql = await adminGraphqlFor(job.shop).catch(rethrow);
      let n = 0;
      try {
        for await (const p of fetchAllProducts(graphql)) {
          await upsertProduct(p);
          n++;
        }
      } catch (err) {
        rethrow(err);
      }
      log.info("sync.products_backfilled", { count: n });
      return;
    }
    case "rebuild_rating_summary": {
      const productId = (job.payload as { productId?: string } | null)?.productId;
      if (productId) await db.$transaction((tx) => rebuildRatingSummary(productId, tx));
      else await rebuildAllRatingSummaries();
      return;
    }
    case "send_email": {
      // The message is stored encrypted (it may hold a verification code); decrypted only here.
      const p = job.payload as { message?: string; kind?: string } | null;
      if (!p?.message) throw new PermanentJobError("job payload has no message");
      const msg = JSON.parse(decrypt(p.message)) as EmailMessage;
      const transport = emailTransport();
      try {
        await transport.send(msg);
      } catch (err) {
        if (err instanceof EmailDeliveryError && err.permanent) throw new PermanentJobError(err.message);
        throw err;
      }
      log.info("email.sent", { kind: p.kind ?? "unknown", transport: transport.name });
      return;
    }
    default:
      throw new PermanentJobError(`unknown job type ${job.type}`);
  }
}

/** Called when a job is dead: the webhook events it stood for are marked FAILED. */
export async function onJobDead(job: Job, error: string) {
  const p = job.payload as Record<string, unknown> | null;
  const subjectId = (p?.orderId ?? p?.productId) as string | undefined;
  if (subjectId) await markEvents({ subjectId, before: new Date() }, "FAILED", error);
}
