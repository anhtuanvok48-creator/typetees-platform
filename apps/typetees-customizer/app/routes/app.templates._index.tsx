import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { redirect, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  DEFAULT_COLORS,
  DEFAULT_FONTS,
  DEFAULT_MAX_TEXT_LENGTH,
  DEFAULT_PRINT_AREAS,
  isProductGid,
} from "../customizer/config";
import {
  getTemplateByProduct,
  listTemplates,
  syncTemplateMetafield,
  upsertTemplate,
} from "../models/customizer.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const templates = await listTemplates(session.shop);
  return {
    templates: templates.map((t) => ({
      id: t.id,
      productTitle: t.productTitle,
      enabled: t.enabled,
      printAreas: t.printAreas,
      fonts: t.fonts.length,
      colors: t.colors.length,
      maxTextLength: t.maxTextLength,
    })),
  };
};

/** Creates a template with default options for the picked product, then opens it. */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const form = await request.formData();
  const productId = form.get("productId");
  if (!isProductGid(productId)) {
    return { error: "Pick a product to customize." };
  }

  const existing = await getTemplateByProduct(session.shop, productId);
  if (existing) return redirect(`/app/templates/${existing.id}`);

  const response = await admin.graphql(
    `#graphql
    query customizerProductTitle($id: ID!) {
      product(id: $id) { id title }
    }`,
    { variables: { id: productId } },
  );
  const json = (await response.json()) as {
    data?: { product?: { id: string; title: string } | null };
  };
  const product = json.data?.product;
  if (!product) return { error: "That product no longer exists." };

  const config = {
    enabled: true,
    printAreas: DEFAULT_PRINT_AREAS,
    fonts: DEFAULT_FONTS,
    colors: DEFAULT_COLORS,
    maxTextLength: DEFAULT_MAX_TEXT_LENGTH,
  };
  const template = await upsertTemplate(session.shop, product, config);
  await syncTemplateMetafield(admin.graphql, product.id, config);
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

  return (
    <s-page heading="Customizer templates">
      <s-button
        slot="primary-action"
        variant="primary"
        onClick={pickProduct}
        {...(fetcher.state !== "idle" ? { loading: true } : {})}
      >
        Add product
      </s-button>

      {templates.length === 0 ? (
        <s-section>
          <s-stack direction="block" gap="base" alignItems="center">
            <s-heading>No customizable products yet</s-heading>
            <s-paragraph>
              Pick a T-shirt to let customers add their own text to it.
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
              <s-table-header format="numeric">Fonts</s-table-header>
              <s-table-header format="numeric">Colors</s-table-header>
              <s-table-header format="numeric">Max characters</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {templates.map((t) => (
                <s-table-row key={t.id}>
                  <s-table-cell>
                    <s-link href={`/app/templates/${t.id}`}>{t.productTitle}</s-link>
                  </s-table-cell>
                  <s-table-cell>
                    <s-badge tone={t.enabled ? "success" : "neutral"}>
                      {t.enabled ? "On" : "Off"}
                    </s-badge>
                  </s-table-cell>
                  <s-table-cell>{t.printAreas.join(", ")}</s-table-cell>
                  <s-table-cell>{t.fonts}</s-table-cell>
                  <s-table-cell>{t.colors}</s-table-cell>
                  <s-table-cell>{t.maxTextLength}</s-table-cell>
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
