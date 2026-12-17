// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { initCustomizers } from "../main";
import { defaultTemplateConfig, toStorefrontConfig } from "../../../app/customizer/schema";

type FetchCall = [string, RequestInit];

function mount(over: (c: ReturnType<typeof defaultTemplateConfig>) => void = () => {}, loggedIn = false) {
  const config = defaultTemplateConfig();
  over(config);
  document.body.innerHTML = `
    <form id="pf" action="/cart/add" method="post">
      <select name="id"><option value="7" selected>M</option><option value="8">L</option></select>
      <div data-typetees-customizer data-product-id="42" data-variant-id="7" data-proxy-base="/apps/typetees" data-logged-in="${loggedIn}" data-product-image="https://cdn.shopify.com/tee.png">
        <script type="application/json" data-config>${JSON.stringify(toStorefrontConfig(config))}</script>
        <script type="application/json" data-variant-images>{"7":"https://cdn.shopify.com/green.png","8":"https://cdn.shopify.com/white.png"}</script>
        <div data-mount></div>
      </div>
      <button type="submit">Add to cart</button>
    </form>`;
  const form = document.querySelector("form")!;
  const submitted: FormData[] = [];
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    submitted.push(new FormData(form));
  });
  initCustomizers();
  const q = <T extends Element>(s: string) => document.querySelector<T>(s)!;
  return { form, submitted, q, root: q<HTMLElement>(".tt") };
}

const ok = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
const buttonByText = (text: string) => [...document.querySelectorAll("button, label")].find((b) => b.textContent === text) as HTMLElement;

beforeEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("storefront customizer", () => {
  it("renders area tabs, the variant mockup and an empty hint", () => {
    const { q } = mount();
    expect([...document.querySelectorAll(".tt-tab")].map((t) => t.textContent)).toEqual(["Front", "Back"]);
    expect(q<HTMLImageElement>(".tt-stage__photo").src).toContain("green.png");
    expect(q(".tt-layers__empty").textContent).toMatch(/Add text or upload an image/);
  });

  it("adds a text layer, renders it in the preview and edits it live", () => {
    const { q } = mount();
    buttonByText("Add text").click();
    expect(q(".tt-stage__print text")?.textContent).toBe("Your text");
    const ta = q<HTMLTextAreaElement>(".tt-props textarea");
    ta.value = "Team\nGreen";
    ta.dispatchEvent(new Event("input"));
    expect(document.querySelectorAll(".tt-stage__print tspan")).toHaveLength(2);
    expect(q(".tt-counter").textContent).toBe("9/40");
  });

  it("switches the mockup when the variant changes", () => {
    const { q } = mount();
    const select = q<HTMLSelectElement>('select[name="id"]');
    select.value = "8";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    expect(q<HTMLImageElement>(".tt-stage__photo").src).toContain("white.png");
  });

  it("blocks add to cart without a design when one is required", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { form, submitted, q } = mount();
    form.requestSubmit();
    await flush();
    expect(submitted).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(q(".tt-error").textContent).toMatch(/Add text or an image/);
  });

  it("lets a blank product through when designs are optional", async () => {
    const { form, submitted } = mount((c) => (c.requireDesign = false));
    form.requestSubmit();
    await flush();
    expect(submitted).toHaveLength(1);
    expect(submitted[0].get("properties[_design_id]")).toBeNull();
  });

  it("saves the design, then adds to cart with the design id and summary", async () => {
    const fetchMock = vi.fn((url: string, init: RequestInit) => {
      void url;
      void init;
      return ok({ designId: "cdesign00000000001", token: "tok", summary: "Front: “Your text”", properties: {} }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { form, submitted } = mount();
    buttonByText("Add text").click();
    form.requestSubmit();
    await flush();
    const [url, init] = fetchMock.mock.calls[0] as unknown as FetchCall;
    expect(url).toBe("/apps/typetees/designs");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ productId: "42", variantId: "7", design: { areas: { front: [{ type: "text", text: "Your text", font: "Inter" }] } } });
    expect(submitted).toHaveLength(1);
    expect(submitted[0].get("properties[_design_id]")).toBe("cdesign00000000001");
    expect(submitted[0].get("properties[Design]")).toBe("Front: “Your text”");
    expect(JSON.parse(localStorage.getItem("typetees:design:42")!)).toEqual({ id: "cdesign00000000001", token: "tok", carted: true });

    // A second add to cart without changes doesn't save again.
    form.requestSubmit();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(submitted).toHaveLength(2);
  });

  it("re-saves after edits and doesn't submit stale properties", async () => {
    let n = 0;
    const fetchMock = vi.fn(() => ok({ designId: "cdesign00000000001", token: "tok", summary: `v${++n}`, properties: {} }));
    vi.stubGlobal("fetch", fetchMock);
    const { form, submitted, q } = mount();
    buttonByText("Add text").click();
    form.requestSubmit();
    await flush();
    const ta = q<HTMLTextAreaElement>(".tt-props textarea");
    ta.value = "Changed";
    ta.dispatchEvent(new Event("input"));
    expect(q<HTMLInputElement>('input[name="properties[_design_id]"]').disabled).toBe(true);
    form.requestSubmit();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // The first version is in the cart, so the edit is saved as a new design.
    const second = JSON.parse((fetchMock.mock.calls[1] as unknown as FetchCall)[1].body as string);
    expect(second.designId).toBeUndefined();
    expect(submitted.at(-1)!.get("properties[Design]")).toBe("v2");
  });

  it("shows server validation errors and doesn't add to cart", async () => {
    vi.stubGlobal("fetch", vi.fn(() => ok({ errors: { "areas.front.0.text": "Keep it short." } }, 422)));
    const { form, submitted, q } = mount();
    buttonByText("Add text").click();
    form.requestSubmit();
    await flush();
    expect(submitted).toHaveLength(0);
    expect(q(".tt-error").textContent).toContain("Keep it short.");
  });

  it("shows a network error and recovers on retry", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockImplementation(() => ok({ designId: "cdesign00000000001", token: "t", summary: "s", properties: {} }));
    vi.stubGlobal("fetch", fetchMock);
    const { form, submitted, q } = mount();
    buttonByText("Add text").click();
    form.requestSubmit();
    await flush();
    expect(q(".tt-error").textContent).toMatch(/Couldn't reach the store/);
    expect(submitted).toHaveLength(0);
    form.requestSubmit();
    await flush();
    expect(submitted).toHaveLength(1);
  });

  it("saves as a new design when the previous one was already ordered (409)", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => ok({ designId: "cdesign00000000001", token: "t1", summary: "s", properties: {} }))
      .mockImplementationOnce(() => ok({ error: "locked" }, 409))
      .mockImplementationOnce(() => ok({ designId: "cdesign00000000002", token: "t2", summary: "s2", properties: {} }));
    vi.stubGlobal("fetch", fetchMock);
    const { form, submitted, q } = mount();
    buttonByText("Add text").click();
    form.requestSubmit();
    await flush();
    const ta = q<HTMLTextAreaElement>(".tt-props textarea");
    ta.value = "New";
    ta.dispatchEvent(new Event("input"));
    form.requestSubmit();
    await flush();
    const third = JSON.parse((fetchMock.mock.calls[2] as unknown as FetchCall)[1].body as string);
    expect(third.designId).toBeUndefined();
    expect(submitted.at(-1)!.get("properties[_design_id]")).toBe("cdesign00000000002");
  });

  /** Browser image decoding and object URLs, which jsdom lacks. */
  function stubImages(size = { width: 1800, height: 900 }, fail = false) {
    vi.stubGlobal("createImageBitmap", vi.fn(() => (fail ? Promise.reject(new Error("decode")) : Promise.resolve({ ...size, close() {} }))));
    let n = 0;
    URL.createObjectURL = vi.fn(() => `blob:local/${++n}`) as typeof URL.createObjectURL;
  }
  const pick = (input: HTMLInputElement, file: File) => {
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change"));
  };
  const png = (bytes: number[] = [1, 2, 3], name = "logo.png") => new File([new Uint8Array(bytes)], name, { type: "image/png" });
  const uploadBody = (id = "cupload0000000000001") => ({ uploadId: id, width: 1800, height: 900, url: "https://app.test/files/x" });

  it("shows a picked image at once from the device and uploads it in the background", async () => {
    stubImages();
    let finish!: (r: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((r) => (finish = r)));
    vi.stubGlobal("fetch", fetchMock);
    const { q } = mount();
    pick(q<HTMLInputElement>('input[type="file"]'), png());
    await flush();
    // On the stage before the upload finishes, from a local object URL.
    const img = q<SVGImageElement>(".tt-stage__print image");
    expect(img.getAttribute("href")).toBe("blob:local/1");
    // 1800px / (150 DPI * 12in) = 1.0 → capped at 0.6 of the area width
    expect(Number(img.getAttribute("width"))).toBe(600);
    expect(q(".tt-quality").getAttribute("data-level")).toBe("great");
    expect(q(".tt-status").textContent).toMatch(/background/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0] as unknown as FetchCall)[0]).toBe("/apps/typetees/uploads");
    finish(new Response(JSON.stringify(uploadBody()), { status: 201 }));
    await flush();
    expect(q(".tt-status").textContent).toBe("Image added.");
    // Edits never call the server: dragging/resizing/rotating are local.
    const size = q<HTMLInputElement>(".tt-props input[type=range]");
    size.value = "40";
    size.dispatchEvent(new Event("input"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("waits for the background upload when saving and sends the server's upload id", async () => {
    stubImages();
    const fetchMock = vi.fn((url: string) =>
      url.endsWith("/uploads") ? ok(uploadBody(), 201) : ok({ designId: "cdesign00000000001", token: "tok", summary: "Front: Image", properties: {} }, 201),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { q } = mount();
    pick(q<HTMLInputElement>('input[type="file"]'), png());
    await flush();
    buttonByText("Save design").click();
    await flush();
    const save = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/designs")) as unknown as FetchCall;
    const body = JSON.parse(save[1].body as string);
    expect(body.design.areas.front[0]).toMatchObject({ type: "image", uploadId: "cupload0000000000001" });
  });

  it("uploads the same file once when it's picked twice", async () => {
    stubImages();
    const fetchMock = vi.fn(() => ok(uploadBody(), 201));
    vi.stubGlobal("fetch", fetchMock);
    const { q } = mount((c) => (c.images.maxLayersPerArea = 3));
    const input = q<HTMLInputElement>('input[type="file"]');
    pick(input, png([9, 9, 9], "a.png"));
    await flush();
    pick(input, png([9, 9, 9], "copy-of-a.png"));
    await flush();
    expect(document.querySelectorAll(".tt-stage__print image")).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a failed background upload on save and reports it if it fails again", async () => {
    stubImages();
    let uploads = 0;
    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith("/uploads")) return ++uploads < 3 ? ok({ error: "Storage unavailable" }, 503) : ok(uploadBody(), 201);
      return ok({ designId: "cdesign00000000001", token: "tok", summary: "Front: Image", properties: {} }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { q } = mount();
    pick(q<HTMLInputElement>('input[type="file"]'), png());
    await flush();
    expect(q(".tt-status").textContent).toMatch(/try again when you save/);
    buttonByText("Save design").click(); // retry 1 fails
    await flush();
    expect(q(".tt-error").textContent).toMatch(/upload failed/i);
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith("/designs"))).toBe(false);
    buttonByText("Save design").click(); // retry 2 succeeds, then saves
    await flush();
    expect(uploads).toBe(3);
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith("/designs"))).toBe(true);
  });

  it("rejects images the browser can't decode or that are too large in pixels, without uploading", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    stubImages(undefined, true);
    const { q } = mount();
    const input = q<HTMLInputElement>('input[type="file"]');
    pick(input, png());
    await flush();
    expect(q(".tt-error").textContent).toMatch(/couldn't read that image/);
    stubImages({ width: 13_000, height: 900 });
    pick(input, png());
    await flush();
    expect(q(".tt-error").textContent).toMatch(/12000px/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("crops locally: zoom and pan show part of the original and lower the print quality", async () => {
    stubImages({ width: 1200, height: 1200 });
    vi.stubGlobal("fetch", vi.fn(() => ok({ ...uploadBody(), width: 1200, height: 1200 }, 201)));
    const { q } = mount();
    pick(q<HTMLInputElement>('input[type="file"]'), png());
    await flush();
    const ranges = [...document.querySelectorAll<HTMLInputElement>(".tt-props input[type=range]")];
    const [, zoom, panX] = ranges; // size, crop zoom, crop left-right, crop top-bottom, rotate
    expect(panX.disabled).toBe(true);
    zoom.value = "200";
    zoom.dispatchEvent(new Event("input"));
    panX.value = "100";
    panX.dispatchEvent(new Event("input"));
    const vb = q(".tt-stage__print svg[viewBox]");
    expect(vb.getAttribute("viewBox")).toBe("600 300 600 600");
    expect(q(".tt-stage__print image").getAttribute("href")).toBe("blob:local/1");
    // 1200 px wide, half of it shown at 0.6 x 12 in → 83 DPI: below the 150 DPI minimum.
    expect(q(".tt-quality").getAttribute("data-level")).toBe("low");
  });

  it("rejects files that are too large or not images before uploading", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { q } = mount((c) => (c.images.maxFileMb = 1));
    const input = q<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, "files", { value: [new File([new Uint8Array(2 * 1024 * 1024)], "big.png", { type: "image/png" })], configurable: true });
    input.dispatchEvent(new Event("change"));
    await flush();
    expect(q(".tt-error").textContent).toMatch(/larger than 1 MB/);
    Object.defineProperty(input, "files", { value: [new File(["<svg/>"], "x.svg", { type: "image/svg+xml" })], configurable: true });
    input.dispatchEvent(new Event("change"));
    await flush();
    expect(q(".tt-error").textContent).toMatch(/PNG, JPEG or WebP/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("restores the last design from this device", async () => {
    localStorage.setItem("typetees:design:42", JSON.stringify({ id: "cdesign00000000009", token: "tok" }));
    vi.stubGlobal("fetch", vi.fn(() => ok({
      id: "cdesign00000000009", token: "tok", productId: "gid://shopify/Product/42", variantId: null, status: "draft", editable: true, summary: "Back: “Hi”",
      document: { version: 1, areas: { back: [{ id: "a", type: "text", text: "Hi", font: "Inter", color: "#000000", sizePt: 40, align: "center", x: 0.5, y: 0.5, rotation: 0 }] } },
      uploads: {},
    })));
    const { q } = mount();
    await flush();
    expect(q(".tt-status").textContent).toMatch(/restored/);
    expect(q('.tt-tab:nth-child(2) .tt-tab__count').textContent).toBe("1");
    expect(q<HTMLInputElement>('input[name="properties[_design_id]"]').value).toBe("cdesign00000000009");
  });

  it("moves the selected layer with arrow keys and removes it with Delete", () => {
    const { q } = mount();
    buttonByText("Add text").click();
    const stage = q<HTMLElement>(".tt-stage");
    stage.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(q(".tt-stage__print tspan").getAttribute("x")).toBe("510");
    stage.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    expect(document.querySelector(".tt-stage__print text")).toBeNull();
  });

  it("enforces per-area text layer limits in the toolbar", () => {
    mount((c) => (c.text.maxLayersPerArea = 1));
    buttonByText("Add text").click();
    expect((buttonByText("Add text") as HTMLButtonElement).disabled).toBe(true);
  });

  it("finds the real add-to-cart form when the block sits outside it, as in Shopify's standard themes", async () => {
    vi.stubGlobal("fetch", vi.fn(() => ok({ designId: "cdesign00000000002", token: "tok", summary: "Front: “Your text”", properties: {} }, 201)));
    const config = defaultTemplateConfig();
    document.body.innerHTML = `
      <section class="shopify-section">
        <form id="product-form-installment-main" action="/cart/add" method="post"><input type="hidden" name="id" value="7"></form>
        <div data-typetees-customizer data-product-id="42" data-variant-id="7" data-proxy-base="/apps/typetees" data-logged-in="false" data-product-image="https://cdn.shopify.com/tee.png">
          <script type="application/json" data-config>${JSON.stringify(toStorefrontConfig(config))}</script>
          <div data-mount></div>
        </div>
        <form id="product-form-main" action="/cart/add" method="post" data-type="add-to-cart-form">
          <input type="hidden" name="id" value="7">
          <button type="submit" name="add">Add to cart</button>
        </form>
      </section>`;
    const form = document.getElementById("product-form-main") as HTMLFormElement;
    const submitted: FormData[] = [];
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      submitted.push(new FormData(form));
    });
    initCustomizers();
    // The variant input named "id" shadows form.id; hidden fields must still point at the form's real id.
    expect(document.querySelector('input[name="properties[_design_id]"]')!.getAttribute("form")).toBe("product-form-main");
    buttonByText("Add text").click();
    form.requestSubmit();
    await flush();
    expect(submitted).toHaveLength(1);
    expect(submitted[0].get("properties[_design_id]")).toBe("cdesign00000000002");
  });

  it("never changes a design that's already in the cart: editing after add to cart saves a new one", async () => {
    let n = 0;
    const fetchMock = vi.fn(() => {
      n++;
      return ok({ designId: `cdesign0000000000${n}`, token: `tok${n}`, summary: `v${n}`, properties: {} }, 201);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { form, submitted, q } = mount();
    buttonByText("Add text").click();
    form.requestSubmit();
    await flush();
    expect(submitted[0].get("properties[_design_id]")).toBe("cdesign00000000001");

    const ta = q<HTMLTextAreaElement>(".tt-props textarea");
    ta.value = "Changed";
    ta.dispatchEvent(new Event("input"));
    form.requestSubmit();
    await flush();
    const second = JSON.parse((fetchMock.mock.calls[1] as unknown as FetchCall)[1].body as string);
    expect(second.designId).toBeUndefined();
    expect(second.token).toBeUndefined();
    expect(submitted[1].get("properties[_design_id]")).toBe("cdesign00000000002");

    // v2 is in the cart too: the next edit forks again, and later edits update that fork.
    ta.value = "Changed again";
    ta.dispatchEvent(new Event("input"));
    buttonByText("Save design").click();
    await flush();
    ta.value = "Changed a third time";
    ta.dispatchEvent(new Event("input"));
    buttonByText("Save design").click();
    await flush();
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse((c as unknown as FetchCall)[1].body as string));
    expect(bodies[2].designId).toBeUndefined();
    expect(bodies[3].designId).toBe("cdesign00000000003");
  });

  describe("zone products (realistic preview)", () => {
    const zoneConfig = (c: ReturnType<typeof defaultTemplateConfig>) => {
      c.text.enabled = false;
      c.images.enabled = false;
      c.zones = [
        { id: "name", areaId: c.areas[0].id, label: "Your name", kind: "text", options: [], placeholder: "", defaultValue: "", required: false, maxLength: 12, uppercase: true, font: c.text.fonts[0], color: "#111318", box: { x: 0.2, y: 0.4, width: 0.6, height: 0.2 }, maxSizePt: 40, minSizePt: 10, align: "center", rotation: 0 },
      ];
    };

    it("shows the product photo, not the flat wrap, while the realistic preview loads", async () => {
      const calls: string[] = [];
      vi.stubGlobal("fetch", vi.fn((url: string) => (calls.push(url), new Promise<Response>(() => {}))));
      const { q } = mount(zoneConfig);
      const stage = q<HTMLElement>(".tt-stage");
      expect(stage.classList.contains("is-pending")).toBe(true);
      expect(q<HTMLImageElement>(".tt-stage__poster-img").src).toBe("https://cdn.shopify.com/green.png");
      expect(q(".tt-stage__poster-status").textContent).toMatch(/Loading your preview/);
      expect(calls.some((u) => u.includes("info=1"))).toBe(true);

      // Picking another colour swaps the stand-in photo too.
      const select = document.querySelector<HTMLSelectElement>("select[name=id]")!;
      select.value = "8";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      expect(q<HTMLImageElement>(".tt-stage__poster-img").src).toBe("https://cdn.shopify.com/white.png");
    });

    it("falls back to the flat preview when the product has no realistic preview", async () => {
      vi.stubGlobal("fetch", vi.fn(() => ok({ available: false, images: 0 })));
      const { q } = mount(zoneConfig);
      await flush();
      expect(q<HTMLElement>(".tt-stage").classList.contains("is-pending")).toBe(false);
      expect(document.querySelector(".tt-stage__poster")).toBeNull();
    });
  });
});
