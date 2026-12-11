import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, redirect, useActionData, useLoaderData, useNavigation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { MAX_TEXT_LENGTH_LIMIT, parseTemplateForm } from "../customizer/config";
import {
  clearTemplateMetafield,
  deleteTemplate,
  getTemplate,
  syncTemplateMetafield,
  upsertTemplate,
} from "../models/customizer.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const template = await getTemplate(session.shop, params.id ?? "");
  if (!template) throw new Response("Template not found", { status: 404 });
  return {
    template: {
      id: template.id,
      productId: template.productId,
      productTitle: template.productTitle,
      enabled: template.enabled,
      printAreas: template.printAreas,
      fonts: template.fonts,
      colors: template.colors,
      maxTextLength: template.maxTextLength,
    },
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const template = await getTemplate(session.shop, params.id ?? "");
  if (!template) throw new Response("Template not found", { status: 404 });

  const form = await request.formData();

  if (form.get("intent") === "delete") {
    await clearTemplateMetafield(admin.graphql, template.productId);
    await deleteTemplate(session.shop, template.id);
    return redirect("/app/templates");
  }

  const parsed = parseTemplateForm({
    enabled: form.get("enabled"),
    printAreas: form.get("printAreas"),
    fonts: form.get("fonts"),
    colors: form.get("colors"),
    maxTextLength: form.get("maxTextLength"),
  });
  if (!parsed.ok) return { errors: parsed.errors, saved: false };

  await upsertTemplate(
    session.shop,
    { id: template.productId, title: template.productTitle },
    parsed.value,
  );
  try {
    await syncTemplateMetafield(admin.graphql, template.productId, parsed.value);
  } catch (error) {
    return { errors: { form: (error as Error).message }, saved: false };
  }
  return { errors: {} as Record<string, string>, saved: true };
};

export default function TemplateEditor() {
  const { template } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const shopify = useAppBridge();
  const errors: Record<string, string> = result?.errors ?? {};
  const busy = navigation.state === "submitting";

  useEffect(() => {
    if (result?.saved) shopify.toast.show("Customizer saved");
  }, [result, shopify]);

  return (
    <s-page heading={template.productTitle}>
      <s-link slot="breadcrumb-actions" href="/app/templates">
        Customizer templates
      </s-link>

      {errors.form && (
        <s-banner tone="critical" heading="Couldn't save">
          {errors.form}
        </s-banner>
      )}

      <Form method="post">
        <s-section heading="Options customers can choose">
          <s-stack direction="block" gap="base">
            <s-checkbox
              name="enabled"
              value="on"
              label="Show the customizer on this product"
              defaultChecked={template.enabled}
            />
            <s-text-field
              name="printAreas"
              label="Print areas"
              details="Comma-separated, for example: Front, Back"
              defaultValue={template.printAreas.join(", ")}
              error={errors.printAreas}
            />
            <s-text-field
              name="fonts"
              label="Fonts"
              details="Comma-separated font names"
              defaultValue={template.fonts.join(", ")}
              error={errors.fonts}
            />
            <s-text-field
              name="colors"
              label="Text colors"
              details="Comma-separated hex colors, for example: #000000, #FFFFFF"
              defaultValue={template.colors.join(", ")}
              error={errors.colors}
            />
            <s-number-field
              name="maxTextLength"
              label="Maximum characters"
              min={1}
              max={MAX_TEXT_LENGTH_LIMIT}
              defaultValue={String(template.maxTextLength)}
              error={errors.maxTextLength}
            />
            <s-stack direction="inline" gap="base">
              <s-button type="submit" variant="primary" {...(busy ? { loading: true } : {})}>
                Save
              </s-button>
            </s-stack>
          </s-stack>
        </s-section>
      </Form>

      <s-section heading="Remove customizer">
        <Form
          method="post"
          onSubmit={(event) => {
            if (!confirm("Remove the customizer from this product?")) event.preventDefault();
          }}
        >
          <input type="hidden" name="intent" value="delete" />
          <s-stack direction="block" gap="base">
            <s-paragraph>
              Customers will no longer see the customizer on this product. Saved designs for it are
              deleted too.
            </s-paragraph>
            <s-button type="submit" tone="critical">
              Remove customizer
            </s-button>
          </s-stack>
        </Form>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
