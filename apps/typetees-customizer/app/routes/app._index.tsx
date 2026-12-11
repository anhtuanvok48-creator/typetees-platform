import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const [templates, enabled, toPrint, printed, failedJobs, pendingJobs] = await Promise.all([
    db.customizerTemplate.count({ where: { shop } }),
    db.customizerTemplate.count({ where: { shop, enabled: true } }),
    db.design.count({ where: { shop, status: "ordered" } }),
    db.design.count({ where: { shop, status: "printed" } }),
    db.job.count({ where: { shop, status: "failed" } }),
    db.job.count({ where: { shop, status: { in: ["queued", "running"] } } }),
  ]);
  return { templates, enabled, toPrint, printed, failedJobs, pendingJobs };
};

function Stat({ label, value, href }: { label: string; value: number; href?: string }) {
  return (
    <s-box padding="base" borderWidth="base" borderRadius="base">
      <s-stack direction="block" gap="small">
        <s-text color="subdued">{label}</s-text>
        <s-heading>{value}</s-heading>
        {href && <s-link href={href}>View</s-link>}
      </s-stack>
    </s-box>
  );
}

export default function Index() {
  const s = useLoaderData<typeof loader>();
  return (
    <s-page heading="Typetees Customizer">
      {s.failedJobs > 0 && (
        <s-banner tone="critical" heading={`${s.failedJobs} print file job${s.failedJobs === 1 ? "" : "s"} failed`}>
          Open the design and choose Regenerate print files.{" "}
          <s-link href="/app/designs?status=ordered">See designs to print</s-link>
        </s-banner>
      )}
      <s-section>
        <s-grid gridTemplateColumns="repeat(auto-fit, minmax(160px, 1fr))" gap="base">
          <Stat label="Designs to print" value={s.toPrint} href="/app/designs?status=ordered" />
          <Stat label="Printed" value={s.printed} href="/app/designs?status=printed" />
          <Stat label="Customizable products" value={s.enabled} href="/app/templates" />
          <Stat label="Files being generated" value={s.pendingJobs} />
        </s-grid>
      </s-section>

      <s-section heading="Set up">
        <s-ordered-list>
          <s-list-item>
            {s.templates > 0 ? "✓ " : ""}
            <s-link href="/app/templates">Add a product</s-link> and choose its print areas, fonts, colors and upload rules.
          </s-list-item>
          <s-list-item>
            In your theme editor, add the <s-text type="strong">Typetees customizer</s-text> block to the product page.
          </s-list-item>
          <s-list-item>Place a test order. Its print files appear under Designs to print within seconds.</s-list-item>
        </s-ordered-list>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
