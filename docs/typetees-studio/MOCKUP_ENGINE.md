# Mockup Engine (Milestone 1, dev only)

Status: engine core implemented on branch `feat/studio-mockup-engine`. It is not wired into any route, worker job, database table or Shopify call yet, and nothing was deployed. `npm run check` passes.

Builds on `MUG_MOCKUP_PILOT.md` (approved 2026-12-12).

![Two-tone renders](pilot-mug/mug-engine-two-tone.jpg)

Black and Navy two-tone variants, with and without sample personalization (MAIN CHARACTER ENERGY / MAYA), from the Daily Mood Club master.

## 1. What was built

| File | Role |
|---|---|
| `app/studio/mockup/view.ts` | `MockupViewConfig` / `MockupSurface` / `ColourFill` / `MockupSide` types and `parseMockupView`, a strict validator with limits (canvas and artboard ≤ 4096 px, ≤ 4 surfaces, ≤ 8 colour fills, ≤ 4 sides, asset keys cannot leave the package, provenance required) |
| `app/studio/mockup/raster.ts` | Pure pixel code on typed arrays: UV-map warp with bilinear sampling, mask, shading multiply clipped to the artwork, Screen highlights, curves LUT, multiply colour fills, flop, window cut with wrap-around |
| `app/studio/mockup/render.server.ts` | sharp I/O: `loadView` (decode and check every asset against the canvas), `prepareArtboard` (cut the mm window from the print master, fit into the artboard), `renderMockup` (composite in PSD layer order, mirror, square crop, 2048 JPEG/WebP), `mockupInputHash` |
| `scripts/studio/render-mockups.ts` + `npm run studio:mockups` | Dev CLI: renders every view in a folder of template packages for a launch product, per colour and side, optionally with sample zone values drawn by the print renderer (`renderPrintSvg`) |
| `tools/studio-mockup-pilot/extract_mug_template.py` | Now also writes `view.json` in the engine format, plus `fill-inside.png` and an automatic `fill-handle.png` |
| Tests: `view.test.ts`, `raster.test.ts`, `render.server.test.ts` | 25 tests: validation errors, blend maths, wrap windows, mirrored sides, colour fills, input hash stability, asset size checks |

Separation rules kept:
- The engine never writes print masters; it reads them and returns a new image.
- Output is presentation only. `MOCKUP_RENDER_KIND = "studio_mockup_render"` is the storage kind to use, so the print pipeline can refuse it.
- Template packages (derived from licensed PSDs) are read through an `AssetReader` callback; in dev that reads a local git-ignored folder, later private R2.

## 2. Two-tone mug

The PSD has no handle mask. The extractor derives one: mug silhouette minus the UV-mapped body (grown 6 px) minus the inside mask, feathered. Variant colours are multiply fills on `handle` and `inside`. Colours in the CLI (`#1b1c1f` Black, `#1f2b4a` Navy) are approximations; match them against supplier photos before listing.

## 3. Measurements (laptop, Node 26, single thread)

| Step | Time per render |
|---|---|
| Load + decode one view's assets (once per view, cacheable) | 260 to 380 ms |
| Prepare artboard (cut + Lanczos resize) | 50 to 80 ms (300 ms on first call) |
| Composite 4000 × 3000 | 100 to 210 ms |
| Crop, resize, JPEG encode | 135 to 170 ms |
| **Total per extra render of a loaded view** | **about 0.3 to 0.45 s** |

32 renders (4 views × 2 sides × 3 colours, plus 8 personalized) took about 10 s.

Memory: one view rendered in a fresh process peaked at about **680 MB RSS**; a full run at about 940 MB. Most of it is full-canvas RGBA layers (background, shading, highlights, masks at 4000 × 3000) and sharp's buffers.

**Go / no-go on pure-TS warps: go.** Speed is fine without OpenCV or WASM. Memory is the real constraint for the Railway worker. Before wiring the job:
1. Crop every layer to the subject box at template-prep time (the mug fills about 45% of the canvas), and store masks as single-channel.
2. Render at the output resolution (scale UV map and layers to 2048 once per view) instead of 4000 × 3000.
3. One view per job, concurrency 1, as the roadmap already says.

Together these should cut peak memory to a fraction; measure again after.

## 4. How to run (dev)

```bash
npm --prefix apps/typetees-customizer run studio:mockups -- --product mug --templates brand/mockup-assets/ceramic-mug/mockups-design-glossy-white-ceramic-mug/template-package --out /tmp/mug-mockups --colours white,black,navy
```

Add `--sample "mood=MAIN CHARACTER ENERGY;name=MAYA"` for a personalized gallery image.

## 5. Not done yet (next steps)

1. Memory reductions in §3.
2. Database tables (`MockupTemplate`, `MockupView`, `MockupSurface`, `GeneratedMockup`) and the Phase 1 migration with the `Design.templateSnapshot` fix. This changes the schema, so it should get its own review.
3. `render_mockup` worker job and private R2 storage for template packages and renders.
4. Studio admin pages (view list, render gallery, approve).
5. Confirm the visible-half convention on the first PrintDoors proof.
6. Second warp source: tumbler pack (Photoshop custom mesh warp).
