// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Exercises the storefront script against markup equivalent to what
// blocks/customizer.liquid renders inside the theme's product form.
const SCRIPT = readFileSync(
  path.resolve(__dirname, "../../extensions/customizer-block/assets/customizer.js"),
  "utf8",
);

function mount(proxyUrl = "/apps/typetees/designs") {
  document.body.innerHTML = `
    <form id="product-form" action="/cart/add" method="post">
      <select name="id"><option value="7" selected>M</option></select>
      <div data-typetees-customizer data-product-id="42" data-proxy-url="${proxyUrl}">
        <div data-preview>Your text</div>
        <input type="text" name="properties[Custom text]" maxlength="12" data-text>
        <small data-counter>0/12</small>
        <select name="properties[Print area]" data-print-area><option>Front</option><option>Back</option></select>
        <select name="properties[Font]" data-font><option>Inter</option><option>Pacifico</option></select>
        <input type="radio" name="properties[Color]" value="#000000" data-color checked>
        <input type="radio" name="properties[Color]" value="#FFFFFF" data-color>
        <input type="hidden" name="properties[_design_id]" value="" data-design-id disabled>
        <p data-error hidden></p>
      </div>
      <button type="submit">Add to cart</button>
    </form>`;
  const form = document.querySelector("form")!;
  const submitted: FormData[] = [];
  // Stands in for the theme's own submit handling (navigation or AJAX cart).
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    submitted.push(new FormData(form));
  });
  new Function(SCRIPT)();
  return {
    form,
    submitted,
    text: document.querySelector<HTMLInputElement>("[data-text]")!,
    preview: document.querySelector<HTMLElement>("[data-preview]")!,
    counter: document.querySelector<HTMLElement>("[data-counter]")!,
    error: document.querySelector<HTMLElement>("[data-error]")!,
  };
}

const type = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe("customizer block script", () => {
  it("updates the preview and character counter as the customer types", () => {
    const ui = mount();
    type(ui.text, "Hi 😀");
    expect(ui.preview.textContent).toBe("Hi 😀");
    expect(ui.counter.textContent).toBe("4/12");
    type(ui.text, "  ");
    expect(ui.preview.textContent).toBe("Your text");
  });

  it("blocks add to cart until text is entered", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const ui = mount();
    ui.form.requestSubmit();
    expect(ui.submitted).toHaveLength(0);
    expect(ui.error.hidden).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("saves the design, then submits with the design id and properties", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ designId: "d_123" }), { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const ui = mount();
    type(ui.text, "Hello");
    document.querySelector<HTMLInputElement>('[value="#FFFFFF"]')!.click();

    ui.form.requestSubmit();
    expect(ui.submitted).toHaveLength(0); // held while saving
    await flush();
    await flush();

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/apps/typetees/designs");
    expect(JSON.parse(init.body as string)).toEqual({
      productId: "42",
      variantId: "7",
      text: "Hello",
      printArea: "Front",
      font: "Inter",
      color: "#FFFFFF",
    });
    expect(ui.submitted).toHaveLength(1);
    const data = ui.submitted[0];
    expect(data.get("properties[_design_id]")).toBe("d_123");
    expect(data.get("properties[Custom text]")).toBe("Hello");
    expect(data.get("properties[Color]")).toBe("#FFFFFF");
  });

  it("shows validation errors from the server and does not submit", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ errors: { text: "Too long" } }), { status: 422 })),
    );
    const ui = mount();
    type(ui.text, "Hello");
    ui.form.requestSubmit();
    await flush();
    await flush();
    expect(ui.submitted).toHaveLength(0);
    expect(ui.error.textContent).toBe("Too long");
  });

  it("still adds to cart without a design id if the proxy is down", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    const ui = mount();
    type(ui.text, "Hello");
    ui.form.requestSubmit();
    await flush();
    await flush();
    expect(ui.submitted).toHaveLength(1);
    expect(ui.submitted[0].get("properties[_design_id]")).toBeNull();
    expect(ui.submitted[0].get("properties[Custom text]")).toBe("Hello");
  });

  it("drops a saved design id when the design changes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ designId: "d_1" }), { status: 201 })),
    );
    const ui = mount();
    type(ui.text, "Hello");
    ui.form.requestSubmit();
    await flush();
    await flush();
    type(ui.text, "Changed");
    expect(document.querySelector<HTMLInputElement>("[data-design-id]")!.disabled).toBe(true);
  });
});
