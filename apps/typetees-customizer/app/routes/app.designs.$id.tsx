import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useRevalidator } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { readTemplateConfig } from "../customizer/schema";
import { getDesignWithFiles, readDocument, setDesignStatus } from "../models/designs.server";
import { enqueue } from "../models/jobs.server";
import { signedFileUrl } from "../services/signing.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const design = await getDesignWithFiles(session.shop, params.id ?? "");
  if (!design) throw new Response("Design not found", { status: 404 });
  const template = readTemplateConfig(design.template.config);
  const document = readDocument(design);
  const job = await db.job.findUnique({ where: { dedupeKey: `render:${design.id}` } });
  const areaLabel = (id: string | null) => template.areas.find((a) => a.id === id)?.label ?? id ?? "";

  // Short-lived links: generated per page view, valid for 30 minutes.
  const file = (f: (typeof design.files)[number]) => ({
    id: f.id,
    kind: f.kind,
    area: areaLabel(f.area),
    width: f.width,
    height: f.height,
    bytes: f.bytes,
    url: signedFileUrl(f.id, 30 * 60),
  });

  return {
    design: {
      id: design.id,
      summary: design.summary,
      status: design.status,
      productTitle: design.template.productTitle,
      productId: design.productId,
      variantId: design.variantId,
      orderId: design.orderId,
      orderName: design.orderName,
      orderedAt: design.orderedAt?.toISOString() ?? null,
      createdAt: design.createdAt.toISOString(),
    },
    layers: Object.entries(document.areas).map(([area, layers]) => ({
      area: areaLabel(area),
      layers: layers.map((l) =>
        l.type === "text"
          ? { kind: "Text", detail: `“${l.text}” · ${l.font} · ${l.color} · ${l.sizePt}pt · ${l.align}${l.rotation ? ` · ${l.rotation}°` : ""}` }
          : { kind: "Image", detail: `${Math.round(l.width * 100)}% wide${l.rotation ? ` · ${l.rotation}°` : ""}` },
      ),
    })),
    mockups: design.files.filter((f) => f.kind === "mockup").map(file),
    printFiles: design.files.filter((f) => f.kind === "print_png" || f.kind === "print_pdf").map(file),
    uploads: design.files.filter((f) => f.kind === "upload").map(file),
    job: job ? { status: job.status, attempts: job.attempts, lastError: job.lastError } : null,
    dpi: template.dpi,
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const design = await db.design.findFirst({ where: { shop: session.shop, id: params.id ?? "" } });
  if (!design) throw new Response("Design not found", { status: 404 });
  const intent = (await request.formData()).get("intent");
  if (intent === "regenerate") {
    await enqueue("render_design", session.shop, { designId: design.id }, { dedupeKey: `render:${design.id}` });
    return { message: "Generating print files" };
  }
  if (intent === "printed" || intent === "ordered") {
    if (!design.orderId) return { message: "Only ordered designs can change status" };
    await setDesignStatus(session.shop, design.id, intent);
    return { message: intent === "printed" ? "Marked as printed" : "Moved back to To print" };
  }
  return { message: "Nothing to do" };
};

const kb = (n: number) => (n > 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.round(n / 1000)} KB`);

export default function DesignDetail() {
  const { design, layers, mockups, printFiles, uploads, job, dpi } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const revalidator = useRevalidator();
  const generating = job && (job.status === "queued" || job.status === "running");

  useEffect(() => {
    if (fetcher.data?.message) shopify.toast.show(fetcher.data.message);
  }, [fetcher.data, shopify]);

  // Refresh while files are being generated.
  useEffect(() => {
    if (!generating) return;
    const t = setInterval(() => revalidator.revalidate(), 3000);
    return () => clearInterval(t);
  }, [generating, revalidator]);

  const orderNumericId = design.orderId?.split("/").pop();

  return (
    <s-page heading={design.summary || "Design"}>
      <s-link slot="breadcrumb-actions" href="/app/designs">
        Designs
      </s-link>
      {design.orderId && (
        <s-button
          slot="primary-action"
          variant="primary"
          onClick={() => fetcher.submit({ intent: design.status === "printed" ? "ordered" : "printed" }, { method: "POST" })}
        >
          {design.status === "printed" ? "Move back to To print" : "Mark as printed"}
        </s-button>
      )}
      {design.orderId && (
        <s-button slot="secondary-actions" onClick={() => fetcher.submit({ intent: "regenerate" }, { method: "POST" })}>
          Regenerate print files
        </s-button>
      )}

      {job?.status === "failed" && (
        <s-banner tone="critical" heading="Print files couldn't be generated">
          {job.lastError} Try Regenerate print files. If it keeps failing, check the app logs.
        </s-banner>
      )}
      {generating && (
        <s-banner tone="info" heading="Generating print files">
          This usually takes a few seconds.
        </s-banner>
      )}

      <s-section heading="Preview">
        {mockups.length ? (
          <s-grid gridTemplateColumns="repeat(auto-fill, minmax(220px, 1fr))" gap="base">
            {mockups.map((m) => (
              <s-stack key={m.id} direction="block" gap="small">
                <img src={m.url} alt={`${m.area} mockup`} style={{ width: "100%", borderRadius: 8, background: "#F3F6F4" }} />
                <s-text>{m.area}</s-text>
              </s-stack>
            ))}
          </s-grid>
        ) : (
          <s-paragraph>Previews are created with the print files once the design is ordered.</s-paragraph>
        )}
      </s-section>

      <s-section heading="Print files">
        {printFiles.length ? (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">File</s-table-header>
              <s-table-header>Size</s-table-header>
              <s-table-header>Download</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {printFiles.map((f) => (
                <s-table-row key={f.id}>
                  <s-table-cell>
                    {f.kind === "print_pdf" ? "PDF, all areas at print size" : `${f.area} PNG, ${f.width}×${f.height}px @ ${dpi} DPI, transparent`}
                  </s-table-cell>
                  <s-table-cell>{kb(f.bytes)}</s-table-cell>
                  <s-table-cell>
                    <s-link href={`${f.url}&download=1`} target="_blank">
                      Download
                    </s-link>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <s-paragraph>{design.orderId ? "Not generated yet." : "Print files are generated when this design is ordered."}</s-paragraph>
        )}
      </s-section>

      <s-section heading="Design details">
        <s-stack direction="block" gap="base">
          {layers.map((a) => (
            <s-stack key={a.area} direction="block" gap="small">
              <s-heading>{a.area}</s-heading>
              <s-unordered-list>
                {a.layers.map((l, i) => (
                  <s-list-item key={i}>
                    {l.kind}: {l.detail}
                  </s-list-item>
                ))}
              </s-unordered-list>
            </s-stack>
          ))}
          {uploads.length > 0 && (
            <s-stack direction="inline" gap="base">
              {uploads.map((u) => (
                <s-link key={u.id} href={`${u.url}&download=1`} target="_blank">
                  Customer image ({u.width}×{u.height}px)
                </s-link>
              ))}
            </s-stack>
          )}
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Order">
        <s-stack direction="block" gap="small">
          <s-text>Product: {design.productTitle}</s-text>
          {design.orderId ? (
            <>
              <s-link href={`shopify://admin/orders/${orderNumericId}`} target="_top">
                Order {design.orderName}
              </s-link>
              <s-text color="subdued">Ordered {design.orderedAt ? new Date(design.orderedAt).toLocaleString() : ""}</s-text>
            </>
          ) : (
            <s-text color="subdued">Not ordered yet. Saved {new Date(design.createdAt).toLocaleString()}</s-text>
          )}
          <s-badge>{design.status}</s-badge>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
