import { redirect, type LoaderFunctionArgs } from "react-router";

// The app only runs embedded in Shopify admin; forward Shopify's launch params.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  if (url.searchParams.get("shop")) throw redirect(`/app?${url.searchParams.toString()}`);
  return new Response("Typetees Review Manager runs inside Shopify admin.", { headers: { "Content-Type": "text/plain" } });
};
