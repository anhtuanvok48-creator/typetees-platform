// Records a design and its print files on the Shopify order, in the app-owned
// order metafield $app:print_files, so staff see them on the order page.

import db from "../db.server";
import { unauthenticated } from "../shopify.server";
import { log } from "./logger.server";

export async function syncOrderMetafield(shop: string, orderId: string) {
  const designs = await db.design.findMany({
    where: { shop, orderId },
    include: { files: { where: { kind: { in: ["print_png", "print_pdf", "mockup"] } }, select: { id: true, kind: true, area: true } } },
    orderBy: { createdAt: "asc" },
  });
  const value = {
    version: 1,
    designs: designs.map((d) => ({
      designId: d.id,
      lineItemId: d.lineItemId,
      summary: d.summary,
      status: d.status,
      appPath: `/app/designs/${d.id}`,
      files: d.files.map((f) => ({ kind: f.kind, area: f.area })),
    })),
  };

  const { admin } = await unauthenticated.admin(shop);
  const response = await admin.graphql(
    `#graphql
    mutation orderPrintFilesSet($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        userErrors { field message }
      }
    }`,
    {
      variables: {
        metafields: [{ ownerId: orderId, namespace: "$app", key: "print_files", type: "json", value: JSON.stringify(value) }],
      },
    },
  );
  const json = (await response.json()) as { data?: { metafieldsSet?: { userErrors: { message: string }[] } } };
  const errors = json.data?.metafieldsSet?.userErrors ?? [];
  if (errors.length) throw new Error(`Order metafield update failed: ${errors.map((e) => e.message).join("; ")}`);
  log.info("order.metafield_synced", { shop, orderId, designs: designs.length });
}
