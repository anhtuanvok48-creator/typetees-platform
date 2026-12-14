import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { redirect, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { defaultTemplateConfig } from "../customizer/schema";
import {
  getTemplateByProduct,
  listTemplates,
  syncCustomizableTag,
  syncTemplateMetafield,
  upsertTemplate,
} from "../models/templates.server";
import { toProductGid } from "../services/proxy.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const templates = await listTemplates(session.shop);
  const counts = await db.design.groupBy({
    by: ["templateId"],
    where: { shop: session.shop, orderId: { not: null } },
    _count: true,
  });
  const ordered = new Map(counts.map((c) => [c.templateId, c._count]));
  const managedRows = await db.customizerTemplate.findMany({
    where: { shop: session.shop, OR: [{ artworkVersionId: { not: null } }, { productApplications: { some: { status: { notIn: ["detached", "deleted", "discarded"] } } } }] },
    select: { id: true },
  });
  const managedIds = new Set(managedRows.map((r) => r.id));
  return {
    templates: templates.map((t) => ({
      id: t.id,
      productTitle: t.productTitle,
      enabled: t.config.enabled,
      areas: t.config.areas.map((a) => a.label),
      text: t.config.text.enabled,
      images: t.config.images.enabled,
      orders: ordered.get(t.id) ?? 0,
      managed: managedIds.has(t.id),
    })),
  };
};

/** Creates a template with default settings for the picked product, then opens it. */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const form = await request.formData();
  const productId = toProductGid(form.get("productId"));
  if (!productId) return { error: "Pick a product to customize." };

  const existing = await getTemplateByProduct(session.shop, productId);
  if (existing) return redirect(`/app/templates/${existing.id}`);
  // A product Typetees Studio manages gets its customizer from Studio (§5.2).
  if (await db.productApplication.findFirst({ where: { shop: session.shop, activeProductId: productId }, select: { id: true } })) {
    return { error: "This product is managed by Typetees Studio. Set it up in Studio." };
  }

  const response = await admin.graphql(
    `#graphql
    query customizerNewProduct($id: ID!) {
      product(id: $id) {
        id
        title
        handle
        featuredMedia { preview { image { url } } }
      }
    }`,
    { variables: { id: productId } },
  );
  const json = (await response.json()) as {
    data?: {
      product?: {
        id: string;
        title: string;
        handle: string;
        featuredMedia?: { preview?: { image?: { url?: string } | null } | null } | null;
      } | null;
    };
  };
  const product = json.data?.product;
  if (!product) return { error: "That product no longer exists." };

  const config = defaultTemplateConfig();
  const photo = product.featuredMedia?.preview?.image?.url ?? "";
  if (photo) config.areas[0].mockupUrl = photo;
  const template = await upsertTemplate(session.shop, product, config);
  await syncTemplateMetafield(admin.graphql, product.id, config);
  await syncCustomizableTag(admin.graphql, product.id, true).catch(() => undefined);
  return redirect(`/app/templates/${template.id}`);
};

export default function TemplatesIndex() {
  const { templates } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();

  useEffect(() => {
    if (fetcher.data && "error" in fetcher.data && fetcher.data.error) {
      shopify.toast.show(fetcher.data.error, { isError: true });
    }
  }, [fetcher.data, shopify]);

  const pickProduct = async () => {
    const selection = await shopify.resourcePicker({ type: "product", action: "select" });
    const picked = selection?.[0];
    if (picked) fetcher.submit({ productId: picked.id }, { method: "POST" });
  };
  const busy = fetcher.state !== "idle";

  return (
    <s-page heading="Customizable products">
      <s-button slot="primary-action" variant="primary" onClick={pickProduct} {...(busy ? { loading: true } : {})}>
        Add product
      </s-button>

      {templates.length === 0 ? (
        <s-section>
          <s-stack direction="block" gap="base" alignItems="center">
            <s-heading>No customizable products yet</s-heading>
            <s-paragraph>
              Pick a T-shirt, hoodie or any product to let customers add their own text and images.
            </s-paragraph>
            <s-button variant="primary" onClick={pickProduct}>
              Add product
            </s-button>
          </s-stack>
        </s-section>
      ) : (
        <s-section padding="none">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Product</s-table-header>
              <s-table-header>Status</s-table-header>
              <s-table-header>Print areas</s-table-header>
              <s-table-header>Allows</s-table-header>
              <s-table-header format="numeric">Ordered designs</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {templates.map((t) => (
                <s-table-row key={t.id}>
                  <s-table-cell>
                    <s-link href={`/app/templates/${t.id}`}>{t.productTitle}</s-link>
                  </s-table-cell>
                  <s-table-cell>
                    <s-badge tone={t.enabled ? "success" : "neutral"}>{t.enabled ? "On" : "Off"}</s-badge>
                    {t.managed && <s-badge tone="info">Managed by Studio</s-badge>}
                  </s-table-cell>
                  <s-table-cell>{t.areas.join(", ")}</s-table-cell>
                  <s-table-cell>{[t.text && "Text", t.images && "Images"].filter(Boolean).join(" + ")}</s-table-cell>
                  <s-table-cell>{t.orders}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        </s-section>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
