import type { LoaderFunctionArgs } from "react-router";
import { getFileById, readFileBytes } from "../models/files.server";
import { verifyFileSignature } from "../services/signing.server";

// GET /files/:id?exp=&sig= — serves a stored file only with a valid, unexpired
// signature (see signing.server.ts). Used for upload previews on the storefront
// and print file downloads in the admin.

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const id = params.id ?? "";
  if (!verifyFileSignature(id, url.searchParams.get("exp"), url.searchParams.get("sig"))) {
    return new Response("Link expired or invalid", { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const file = await getFileById(id);
  const bytes = file ? await readFileBytes(file) : null;
  if (!file || !bytes) return new Response("Not found", { status: 404 });

  const ext = file.mimeType === "application/pdf" ? "pdf" : file.mimeType === "image/jpeg" ? "jpg" : "png";
  const download = url.searchParams.get("download") === "1";
  const name = `typetees-${file.kind}${file.area ? `-${file.area}` : ""}-${file.id}.${ext}`;
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "cross-origin",
    },
  });
};
