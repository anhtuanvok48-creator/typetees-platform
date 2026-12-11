import { readFile } from "node:fs/promises";
import type { LoaderFunctionArgs } from "react-router";
import { fontById } from "../customizer/fonts";
import { fontFilePath } from "../services/fonts.server";

// Storefront: GET /apps/typetees/fonts/:id.ttf — the exact font files used for
// print rendering, so the preview matches the print. Public (OFL fonts), cached.

export const loader = async ({ params }: LoaderFunctionArgs) => {
  const match = /^([a-z0-9-]+)\.ttf$/.exec(params.file ?? "");
  const font = match ? fontById(match[1]) : undefined;
  if (!font) return new Response("Not found", { status: 404 });
  const bytes = await readFile(fontFilePath(font));
  return new Response(bytes, {
    headers: {
      "Content-Type": "font/ttf",
      "Cache-Control": "public, max-age=31536000, immutable",
      "Access-Control-Allow-Origin": "*",
    },
  });
};
