import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { data, redirect, useActionData, useLoaderData, useNavigation, useSubmit } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { FONT_CATALOG } from "../customizer/fonts";
import {
  LIMITS,
  parseTemplateConfig,
  slugifyAreaId,
  type PrintArea,
  type TemplateConfig,
} from "../customizer/schema";
import {
  clearTemplateMetafield,
  deleteTemplate,
  getTemplate,
  syncCustomizableTag,
  syncTemplateMetafield,
  upsertTemplate,
} from "../models/templates.server";
import { log } from "../services/logger.server";
import { studioManagedReason } from "../models/studio-application-ops.server";

interface ProductImage {
  url: string;
  altText: string | null;
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const template = await getTemplate(session.shop, params.id ?? "");
  if (!template) throw new Response("Template not found", { status: 404 });

  let images: ProductImage[] = [];
  let productExists = true;
  try {
    const response = await admin.graphql(
      `#graphql
      query customizerProductImages($id: ID!) {
        product(id: $id) {
          id
          images(first: 20) { nodes { url altText } }
        }
      }`,
      { variables: { id: template.productId } },
    );
    const json = (await response.json()) as { data?: { product?: { images: { nodes: ProductImage[] } } | null } };
    productExists = Boolean(json.data?.product);
    images = json.data?.product?.images.nodes ?? [];
  } catch (err) {
    log.warn("admin.product_images_failed", { shop: session.shop, err });
  }

  const managed = await studioManagedReason(session.shop, template);
  return {
    managed,
    template: {
      id: template.id,
      productId: template.productId,
      productTitle: template.productTitle,
      config: template.config,
    },
    images,
    productExists,
    fonts: FONT_CATALOG.map((f) => ({ family: f.family, category: f.category })),
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const template = await getTemplate(session.shop, params.id ?? "");
  if (!template) throw new Response("Template not found", { status: 404 });
  const form = await request.formData();

  // Typetees Studio owns this template (design §5.2): refuse save and delete
  // server-side, whatever the client sends.
  const managed = await studioManagedReason(session.shop, template);
  if (managed) return data({ errors: { form: managed.reason } as Record<string, string>, saved: false }, { status: 403 });

  if (form.get("intent") === "delete") {
    try {
      await clearTemplateMetafield(admin.graphql, template.productId);
      await syncCustomizableTag(admin.graphql, template.productId, false);
    } catch (err) {
      // The product may already be deleted in Shopify; still remove our template.
      log.warn("admin.clear_metafield_failed", { shop: session.shop, err });
    }
    await deleteTemplate(session.shop, template.id);
    return redirect("/app/templates");
  }

  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("config") ?? ""));
  } catch {
    return { errors: { form: "Couldn't read the settings. Reload and try again." }, saved: false };
  }
  const parsed = parseTemplateConfig(raw);
  if (!parsed.ok) return { errors: parsed.errors, saved: false };

  await upsertTemplate(session.shop, { id: template.productId, title: template.productTitle }, parsed.value);
  try {
    await syncTemplateMetafield(admin.graphql, template.productId, parsed.value);
  } catch (err) {
    log.error("admin.sync_metafield_failed", { shop: session.shop, templateId: template.id, err });
    return {
      errors: { form: `Saved, but the storefront wasn't updated: ${(err as Error).message}. Save again to retry.` },
      saved: false,
    };
  }
  try {
    await syncCustomizableTag(admin.graphql, template.productId, parsed.value.enabled);
  } catch (err) {
    // The tag only drives a storefront badge; never fail the save over it.
    log.warn("admin.sync_tag_failed", { shop: session.shop, templateId: template.id, err });
  }
  return { errors: {} as Record<string, string>, saved: true };
};

// ---------------------------------------------------------------------------

type Ev = { currentTarget: unknown };
const val = (e: Ev) => (e.currentTarget as { value: string }).value;
const checked = (e: Ev) => (e.currentTarget as { checked: boolean }).checked;
const pct = (n: number) => String(Math.round(n * 1000) / 10);
const fromPct = (s: string) => Number(s) / 100;

function AreaEditor({
  area,
  index,
  images,
  errors,
  onChange,
  onRemove,
  canRemove,
}: {
  area: PrintArea;
  index: number;
  images: ProductImage[];
  errors: Record<string, string>;
  onChange: (a: PrintArea) => void;
  onRemove: () => void;
  canRemove: boolean;
}) {
  const e = (k: string) => errors[`areas.${index}.${k}`];
  const setBox = (k: keyof PrintArea["box"], v: string) => onChange({ ...area, box: { ...area.box, [k]: fromPct(v) } });

  return (
    <s-box padding="base" borderWidth="base" borderRadius="base">
      <s-grid gridTemplateColumns="minmax(0, 1fr) 220px" gap="base">
        <s-stack direction="block" gap="base">
          <s-grid gridTemplateColumns="1fr 1fr" gap="base">
            <s-text-field
              label="Name"
              value={area.label}
              error={e("label") ?? e("id")}
              onInput={(ev) => {
                const label = val(ev);
                onChange({ ...area, label, id: area.id && area.id !== slugifyAreaId(area.label) ? area.id : slugifyAreaId(label) });
              }}
            />
            <s-select
              label="Mockup photo"
              value={area.mockupUrl}
              onChange={(ev) => onChange({ ...area, mockupUrl: val(ev) })}
              error={e("mockupUrl")}
            >
              <s-option value="">Use the selected variant&apos;s image</s-option>
              {images.map((img, i) => (
                <s-option key={img.url} value={img.url}>
                  {img.altText || `Product image ${i + 1}`}
                </s-option>
              ))}
              {area.mockupUrl && !images.some((i) => i.url === area.mockupUrl) && (
                <s-option value={area.mockupUrl}>Current image</s-option>
              )}
            </s-select>
          </s-grid>
          <s-text color="subdued">Print box on the photo (% of the photo)</s-text>
          <s-grid gridTemplateColumns="repeat(4, 1fr)" gap="small">
            <s-number-field label="Left" suffix="%" min={0} max={100} step={0.5} value={pct(area.box.x)} onInput={(ev) => setBox("x", val(ev))} />
            <s-number-field label="Top" suffix="%" min={0} max={100} step={0.5} value={pct(area.box.y)} onInput={(ev) => setBox("y", val(ev))} />
            <s-number-field label="Width" suffix="%" min={2} max={100} step={0.5} value={pct(area.box.width)} onInput={(ev) => setBox("width", val(ev))} />
            <s-number-field label="Height" suffix="%" min={2} max={100} step={0.5} value={pct(area.box.height)} onInput={(ev) => setBox("height", val(ev))} />
          </s-grid>
          {e("box") && <s-text tone="critical">{e("box")}</s-text>}
          <s-grid gridTemplateColumns="1fr 1fr" gap="base">
            <s-number-field label="Print width" suffix="in" min={0.5} max={LIMITS.maxPrintIn} step={0.25} value={String(area.widthIn)} error={e("size")} onInput={(ev) => onChange({ ...area, widthIn: Number(val(ev)) })} />
            <s-number-field label="Print height" suffix="in" min={0.5} max={LIMITS.maxPrintIn} step={0.25} value={String(area.heightIn)} onInput={(ev) => onChange({ ...area, heightIn: Number(val(ev)) })} />
          </s-grid>
          <s-text-field
            label="Locked artwork (optional)"
            details="Shopify CDN URL of the print-ready artwork for this area. It's printed under the personalization and customers can't move or change it."
            value={area.artworkUrl ?? ""}
            error={e("artworkUrl")}
            onInput={(ev) => onChange({ ...area, artworkUrl: val(ev).trim() })}
          />
          {canRemove && (
            <s-stack direction="inline">
              <s-button tone="critical" variant="tertiary" onClick={onRemove}>
                Remove {area.label || "print area"}
              </s-button>
            </s-stack>
          )}
        </s-stack>
        <div
          aria-label={`Preview of the ${area.label} print box`}
          style={{ position: "relative", background: "#F3F6F4", borderRadius: 8, overflow: "hidden", aspectRatio: "1 / 1.15" }}
        >
          {area.mockupUrl ? (
            <img src={area.mockupUrl} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" }} />
          ) : (
            <span style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "#6D7175", fontSize: 12, padding: 8, textAlign: "center" }}>
              Variant image appears here
            </span>
          )}
          <div
            style={{
              position: "absolute",
              left: `${area.box.x * 100}%`,
              top: `${area.box.y * 100}%`,
              width: `${area.box.width * 100}%`,
              height: `${area.box.height * 100}%`,
              border: "2px dashed #0B7A3E",
              background: "rgba(11,122,62,0.08)",
            }}
          />
        </div>
      </s-grid>
    </s-box>
  );
}

export default function TemplateEditor() {
  const { template, images, fonts, productExists, managed } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const submit = useSubmit();
  const shopify = useAppBridge();
  const [config, setConfig] = useState<TemplateConfig>(template.config);
  const [colorsText, setColorsText] = useState(template.config.text.colors.join(", "));
  const [zonesText, setZonesText] = useState(template.config.zones.length ? JSON.stringify(template.config.zones, null, 2) : "");
  const [zonesJsonError, setZonesJsonError] = useState("");
  const errors: Record<string, string> = result?.errors ?? {};
  const saving = navigation.state === "submitting" && navigation.formData?.get("intent") !== "delete";

  useEffect(() => setConfig(template.config), [template.config]);
  useEffect(() => {
    if (result?.saved) shopify.toast.show("Customizer saved");
  }, [result, shopify]);

  const set = (patch: Partial<TemplateConfig>) => setConfig((c) => ({ ...c, ...patch }));
  const setText = (patch: Partial<TemplateConfig["text"]>) => setConfig((c) => ({ ...c, text: { ...c.text, ...patch } }));
  const setImages = (patch: Partial<TemplateConfig["images"]>) => setConfig((c) => ({ ...c, images: { ...c.images, ...patch } }));
  const setArea = (i: number, a: PrintArea) => setConfig((c) => ({ ...c, areas: c.areas.map((x, j) => (j === i ? a : x)) }));

  const save = () => {
    const colors = colorsText.split(/[,\s]+/).filter(Boolean);
    let zones: unknown = [];
    if (zonesText.trim()) {
      try {
        zones = JSON.parse(zonesText);
      } catch {
        setZonesJsonError("Personalization zones must be valid JSON.");
        return;
      }
    }
    setZonesJsonError("");
    submit({ config: JSON.stringify({ ...config, text: { ...config.text, colors }, zones }) }, { method: "POST" });
  };
  const remove = () => {
    if (confirm("Remove the customizer from this product? Existing ordered designs and print files are kept.")) {
      submit({ intent: "delete" }, { method: "POST" });
    }
  };
  const addArea = () => {
    const n = config.areas.length + 1;
    const label = `Area ${n}`;
    set({
      areas: [...config.areas, { id: slugifyAreaId(label), label, mockupUrl: "", artworkUrl: "", box: { x: 0.3, y: 0.25, width: 0.4, height: 0.45 }, widthIn: 10, heightIn: 12 }],
    });
  };
  const errorList = Object.entries(errors).filter(([k]) => k !== "form");

  return (
    <s-page heading={template.productTitle}>
      <s-link slot="breadcrumb-actions" href="/app/templates">
        Customizable products
      </s-link>
      <s-button slot="primary-action" variant="primary" onClick={save} {...(saving ? { loading: true } : {})} {...(managed ? { disabled: true } : {})}>
        Save
      </s-button>
      <s-button slot="secondary-actions" tone="critical" onClick={remove} {...(managed ? { disabled: true } : {})}>
        Remove customizer
      </s-button>

      {managed && (
        <s-banner tone="info" heading="Managed by Typetees Studio">
          {managed.reason}{" "}
          {managed.applicationId && <s-link href={`/app/studio/applications/${managed.applicationId}`}>Open in Studio</s-link>}
        </s-banner>
      )}

      {!productExists && (
        <s-banner tone="warning" heading="This product was deleted in Shopify">
          Customers can&apos;t buy it any more. You can remove the customizer.
        </s-banner>
      )}
      {errors.form && (
        <s-banner tone="critical" heading="Couldn't save">
          {errors.form}
        </s-banner>
      )}
      {errorList.length > 0 && (
        <s-banner tone="critical" heading={`Fix ${errorList.length} issue${errorList.length === 1 ? "" : "s"} before saving`}>
          <s-unordered-list>
            {errorList.map(([k, v]) => (
              <s-list-item key={k}>{v}</s-list-item>
            ))}
          </s-unordered-list>
        </s-banner>
      )}

      <s-section heading="Customizer">
        <s-stack direction="block" gap="base">
          <s-checkbox label="Show the customizer on this product" checked={config.enabled} onChange={(e) => set({ enabled: checked(e) })} />
          <s-checkbox
            label="Require a design before add to cart"
            details="Turn off to also sell the product blank."
            checked={config.requireDesign}
            onChange={(e) => set({ requireDesign: checked(e) })}
          />
          <s-select label="Print file resolution" value={String(config.dpi)} onChange={(e) => set({ dpi: Number(val(e)) })} error={errors.dpi}>
            {LIMITS.dpiOptions.map((d) => (
              <s-option key={d} value={String(d)}>
                {d} DPI{d === 300 ? " (recommended for DTG and screen print)" : ""}
              </s-option>
            ))}
          </s-select>
        </s-stack>
      </s-section>

      <s-section heading="Print areas">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Each print area is a side customers can design, like Front or Back. Position the box where the print goes on the photo, and
            set the real print size.
          </s-paragraph>
          {errors.areas && <s-text tone="critical">{errors.areas}</s-text>}
          {config.areas.map((area, i) => (
            <AreaEditor
              key={i}
              area={area}
              index={i}
              images={images}
              errors={errors}
              canRemove={config.areas.length > 1}
              onChange={(a) => setArea(i, a)}
              onRemove={() => set({ areas: config.areas.filter((_, j) => j !== i) })}
            />
          ))}
          {config.areas.length < LIMITS.maxAreas && (
            <s-stack direction="inline">
              <s-button onClick={addArea}>Add print area</s-button>
            </s-stack>
          )}
        </s-stack>
      </s-section>

      <s-section heading="Personalization zones">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            For products with locked artwork: up to 2 predefined text fields (a name, initials or a slogan picked from a list). When
            zones are set, free text and image uploads must be off. Leave empty for a free-form customizer.
          </s-paragraph>
          {config.zones.length > 0 && (
            <s-unordered-list>
              {config.zones.map((z) => (
                <s-list-item key={z.id}>
                  {z.label} ({z.kind === "choice" ? `${z.options.length} options` : `up to ${z.maxLength} characters`}, {z.font}, {z.color}
                  {z.required ? ", required" : ""}) on {config.areas.find((a) => a.id === z.areaId)?.label ?? z.areaId}
                </s-list-item>
              ))}
            </s-unordered-list>
          )}
          <s-text-area
            label="Zones (JSON)"
            rows={12}
            value={zonesText}
            error={zonesJsonError || errors.zones || Object.entries(errors).find(([k]) => k.startsWith("zones."))?.[1]}
            onInput={(e) => setZonesText(val(e))}
          />
        </s-stack>
      </s-section>

      <s-section heading="Text">
        <s-stack direction="block" gap="base">
          <s-checkbox label="Let customers add text" checked={config.text.enabled} onChange={(e) => setText({ enabled: checked(e) })} />
          {config.text.enabled && (
            <>
              <s-choice-list
                label="Fonts"
                name="fonts"
                multiple
                error={errors["text.fonts"]}
                onChange={(e) => {
                  const values = (e.currentTarget as unknown as { values: string[] }).values;
                  setText({ fonts: values });
                }}
              >
                {fonts.map((f) => (
                  <s-choice key={f.family} value={f.family} selected={config.text.fonts.includes(f.family)}>
                    <span style={{ fontFamily: f.family }}>{f.family}</span>
                  </s-choice>
                ))}
              </s-choice-list>
              <s-text-field
                label="Text colors"
                details="Hex colors separated by commas, for example #000000, #FFFFFF, #0B7A3E"
                value={colorsText}
                error={errors["text.colors"]}
                onInput={(e) => setColorsText(val(e))}
              />
              <s-stack direction="inline" gap="small">
                {colorsText
                  .split(/[,\s]+/)
                  .filter((c) => /^#[0-9a-f]{6}$/i.test(c))
                  .map((c) => (
                    <span key={c} title={c} style={{ width: 24, height: 24, borderRadius: 12, background: c, border: "1px solid #c9cccf", display: "inline-block" }} />
                  ))}
              </s-stack>
              <s-checkbox label="Also allow any custom color" checked={config.text.allowCustomColor} onChange={(e) => setText({ allowCustomColor: checked(e) })} />
              <s-grid gridTemplateColumns="repeat(auto-fit, minmax(160px, 1fr))" gap="base">
                <s-number-field label="Smallest size" suffix="pt" min={LIMITS.minSizePt} max={LIMITS.maxSizePt} value={String(config.text.minSizePt)} error={errors["text.size"]} onInput={(e) => setText({ minSizePt: Number(val(e)) })} />
                <s-number-field label="Largest size" suffix="pt" min={LIMITS.minSizePt} max={LIMITS.maxSizePt} value={String(config.text.maxSizePt)} onInput={(e) => setText({ maxSizePt: Number(val(e)) })} />
                <s-number-field label="Max characters" min={1} max={LIMITS.maxTextLength} value={String(config.text.maxLength)} error={errors["text.maxLength"]} onInput={(e) => setText({ maxLength: Number(val(e)) })} />
                <s-number-field label="Max lines" min={1} max={LIMITS.maxLines} value={String(config.text.maxLines)} error={errors["text.maxLines"]} onInput={(e) => setText({ maxLines: Number(val(e)) })} />
                <s-number-field label="Text layers per area" min={1} max={LIMITS.maxLayersPerArea} value={String(config.text.maxLayersPerArea)} error={errors["text.maxLayersPerArea"]} onInput={(e) => setText({ maxLayersPerArea: Number(val(e)) })} />
              </s-grid>
            </>
          )}
        </s-stack>
      </s-section>

      <s-section heading="Images">
        <s-stack direction="block" gap="base">
          <s-checkbox label="Let customers upload images" details="PNG, JPEG or WebP." checked={config.images.enabled} onChange={(e) => setImages({ enabled: checked(e) })} />
          {config.images.enabled && (
            <s-grid gridTemplateColumns="repeat(auto-fit, minmax(160px, 1fr))" gap="base">
              <s-number-field label="Max file size" suffix="MB" min={1} max={LIMITS.maxFileMb} value={String(config.images.maxFileMb)} error={errors["images.maxFileMb"]} onInput={(e) => setImages({ maxFileMb: Number(val(e)) })} />
              <s-number-field
                label="Minimum print quality"
                suffix="DPI"
                details="Images that would print below this are rejected. 0 turns the check off."
                min={0}
                max={600}
                value={String(config.images.minDpi)}
                error={errors["images.minDpi"]}
                onInput={(e) => setImages({ minDpi: Number(val(e)) })}
              />
              <s-number-field label="Images per area" min={1} max={LIMITS.maxLayersPerArea} value={String(config.images.maxLayersPerArea)} error={errors["images.maxLayersPerArea"]} onInput={(e) => setImages({ maxLayersPerArea: Number(val(e)) })} />
            </s-grid>
          )}
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="On your storefront">
        <s-paragraph>
          In the theme editor, open this product&apos;s template and add the <s-text type="strong">Typetees customizer</s-text> app
          block to the product information section.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
