import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  return null;
};

export default function Index() {
  return (
    <s-page heading="Typetees Customizer">
      <s-section heading="Welcome">
        <s-paragraph>
          Let customers add their own text to your T-shirts. Set up which
          products are customizable on the{" "}
          <s-link href="/app/templates">Customizer templates</s-link> page,
          then add the Typetees customizer block to your product page in the
          theme editor.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
