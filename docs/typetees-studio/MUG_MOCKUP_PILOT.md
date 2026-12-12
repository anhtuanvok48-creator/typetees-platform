# Ceramic Mug Mockup Pilot

Status: pilot complete, **not** an implementation. Pilot code lives in `tools/studio-mockup-pilot/` (outside the app, not imported by production code, not deployed). No Shopify, theme, database or infrastructure change. The original PSD files were only read.

Inputs:
- Mockup pack: Mockups Design "Glossy White Ceramic Mug" (MD1231), 4 views. See `MOCKUP_ASSET_AUDIT.md` §3.1.
- Artwork: the Daily Mood Club mug master, `docs/product-launch/design/3-mug/production/wrap.png` (4429 × 1897 px, 225 × 96.4 mm, 500 dpi). It is used read-only, as a production file is never altered by the mockup step.

## 1. Result

![Renders](pilot-mug/mug-pilot-renders.jpg)

- **8 mockups** generated: 4 views × 2 sides (left panel facing camera, and right panel by mirroring the scene).
- Every output is **2048 × 2048 px sRGB JPEG, quality 90**, square-cropped around the mug (about 190 to 260 KB each). A 4000 × 3000 PNG master per render is kept for review.
- Render time: **0.7 to 1.2 s per view** on a laptop in plain Node (sharp + JS loops), single thread, no GPU.
- Placement matches Photoshop: the renderer was checked against the creator's own preview JPGs (next section).
- The originals are unchanged: ZIP checksums before and after are identical; PSDs were opened read-only from a temporary copy.

## 2. How placement and quality were verified

### 2.1 Warp fit against Photoshop's own render

Each PSD contains Photoshop's rendering of the default placeholder artwork inside the smart object. The pilot fits a warp model, warps the same placeholder with it, and overlays the two.

![Warp fit](pilot-mug/mug-pilot-warp-fit.jpg)

Green = Photoshop's pixels, red = our model, yellow = both agree. The blue grid is the fitted artwork surface (10 × 10 cells of the smart object).

| View | Wrap visible | Alpha RMS, cylinder only | Alpha RMS, with residual grid | Residual correction |
|---|---|---|---|---|
| 1 (3/4, handle right) | 183° | 0.151 | 0.129 | ≤ 14 px |
| 2 (tilted close-up) | 185° | 0.255 | 0.156 | ≤ 60 px (bound) |
| 3 (straight front) | 183° | 0.157 | 0.154 | ≤ 23 px |
| 4 (floating, tilted) | 184° | 0.236 | 0.125 | ≤ 60 px (bound) |

Alpha RMS is measured on 2 px-blurred alpha, so anti-aliased edges alone give about 0.1. Views 2 and 4 needed the residual grid to line up; after it, all four views overlay within a few pixels across the whole surface.

### 2.2 Full render against the creator's preview

The whole pipeline (warp + shading + highlights + curves) was run on the placeholder artwork and compared with the creator's 1600 × 1200 preview JPG:

![Calibration](pilot-mug/mug-pilot-calibration.jpg)

Left: our render. Right: creator's preview.

| View | Mean absolute error (0 to 255) | PSNR |
|---|---|---|
| 1 | 2.95 | 30.3 dB |
| 2 | 4.33 | 25.7 dB |
| 3 | 3.24 | 29.2 dB |
| 4 | 3.35 | 28.9 dB |

Remaining differences come from the preview's JPEG compression, the Vibrance +3 adjustment the pilot skips, and edge misfit on the tilted view 2. They are not visible at listing size.

### 2.3 Visual checks on the Daily Mood Club artwork

- Artwork is never upscaled: the 129 mm visible window is 2,540 source px, drawn into a 2150 px smart object, then shown at about 1,300 px on the 4000 px canvas.
- Text edges are sharp at 100% zoom; shading and gloss fall naturally across the print.
- The mug's own shadow, inner rim and handle come from the photo and stay untouched.
- On views 1 and 4 a thin blue edge of the right-hand card shows next to the handle. That is correct for this artwork if the left half faces the camera, and it is the first thing to check against a PrintDoors proof.

### 2.4 Known gaps

1. **Two-tone mug.** Our product has a Black or Navy handle and inside. The pack can recolour the inside (it has an `Inside` mask) but has no handle mask. Renders above show an all-white mug. Fix: draw one handle mask per view (once, by hand), then tint inside and handle per variant.
2. **Which half faces the camera.** The pilot assumes the left half of the wrap is visible with the handle on the right. PrintDoors does not publish this (see the mug SPEC open points). Confirm on the first proof; it is one number per view in the config.
3. **Mirrored side.** The right-panel images mirror the photo (light comes from the other side). Acceptable for a listing; a true second angle would need another pack or our own photo.
4. **Vibrance** (+3) is skipped.

## 3. Rendering workflow

Two separate steps. The heavy one runs once per mockup view; the light one runs per artwork.

### 3.1 Template preparation (once per view, offline)

`tools/studio-mockup-pilot/extract_mug_template.py` (Python, psd-tools, numpy, scipy). Run by an admin on a local machine; PSDs never go to the server.

1. Open the PSD read-only. Find the visible smart object named `Design` and read its placed data: content size (2150 × 1550), corner quad, warp style.
2. Read Photoshop's rendered pixels for that layer and the placeholder content inside the smart object.
3. Fit the warp: a cylinder model (wrap angle, top and bottom ellipse bow, four corner offsets) by multi-start least squares on blurred alpha, then a bounded 5 × 4 residual grid (≤ 60 px).
4. Invert the fitted model into a **UV map**: for every canvas pixel in the warp box, the (u, v) position in the artwork, stored as Uint16 pairs (`uv.bin`). 65535 marks "no artwork here".
5. Export the other layers as flat PNGs: `background.png` (scene with the design stack hidden), `shading.png` (Multiply layer), `highlights.png` (Screen layer), `design-mask.png` (group mask), and the master Curves as a 256-entry LUT.
6. Write `template.json` with sizes, warp parameters, fit residuals, subject box and layer order.

Output: one template package per view, about 50 MB uncompressed PNG (can shrink to a fraction by cropping to the subject box and using WebP lossless). Stored privately, never published.

### 3.2 Render (per artwork, per view)

`tools/studio-mockup-pilot/render-mug-mockups.mjs` (Node, sharp from the app's dependencies).

1. **Load artwork.** Read the print master for the `wrap` print area.
2. **Map print area to the view.** Cut the visible window (129 mm starting at the side's offset) out of the wrap, scale it by width to the smart object size, centre it vertically. Flip it for mirrored sides.
3. **Warp.** For each pixel in the UV box, look up (u, v) and sample the artwork bilinearly.
4. **Composite** in Photoshop's layer order: background → artwork (Normal, × design mask) → shading (Multiply, clipped to the artwork) → highlights (Screen) → master Curves LUT.
5. **Mirror** the whole image back for mirrored sides, so text reads correctly.
6. **Export.** Square crop centred on the mug, resize to 2048 px with Lanczos, sRGB JPEG q90. Optional full-size PNG.
7. **Report.** `report.json` lists every file, timing and calibration metrics.

How to rerun the pilot (local only):

```bash
python3 -m venv /tmp/studio-pilot && /tmp/studio-pilot/bin/pip install psd-tools numpy scipy pillow
```

```bash
/tmp/studio-pilot/bin/python -I tools/studio-mockup-pilot/extract_mug_template.py <extracted>/Mug_Mockup_1.psd <templates>/mug-view-1
```

```bash
node tools/studio-mockup-pilot/render-mug-mockups.mjs <templates> docs/product-launch/design/3-mug/production/wrap.png <out> --previews <extracted>
```

## 4. Architecture proposal

The pilot confirms the plan in `MOCKUP_RENDERING_DESIGN.md` and changes one thing: **the runtime warp should be a precomputed UV map**, not a warp type chosen at render time. Every warp (cylinder, mesh, homography, Photoshop custom warp, hand-placed corners) is turned into a UV map when the template is prepared. The renderer then has one generic code path, needs no Photoshop knowledge, and gives the same pixels every time.

### 4.1 Entities and how they connect

```
ProductBase ──< PrintArea                     (production geometry: mm, dpi, supplier view)
     │
     └──< MockupTemplate ──< MockupView ──< MockupSurface   (presentation only)
                                                │
                                   maps a PrintArea window onto the photo
Artwork ──< ArtworkFile (one master per PrintArea, private R2)
   └──< CustomizationConfig (zones, from app/customizer/zones.ts)
Artwork × MockupView (+ sample zone values) ──> GeneratedMockup ──> Gallery (ordered)
```

| Entity | Role | Pilot finding |
|---|---|---|
| **Product Base** | The physical product (PD 2891 mug, colours, variants). Owns print areas and mockup templates. | Variant colour matters for mockups (two-tone handle). Mockup views need to know which colour fills to apply per variant. |
| **Print Area** | Production truth: 225 × 96.4 mm at 500 dpi, supplier view id. | The mockup reads a **window** of the print area in mm (start 0 mm, width 129 mm), never pixels, so the same view works for any DPI and any artwork version. |
| **Artwork** | Locked master per print area plus versions. | The renderer only reads the master; it never writes it. Mockups are derived, never production files. |
| **Customization Zone** | Personalization boxes (mood, name) on the print area. | For gallery mockups, zones are drawn with sample values using the same zone renderer as print (`buildZoneDesign`), before the window is cut. The mockup engine itself knows nothing about zones. |
| **Mockup Template** | One licensed pack (MD1231) with provenance, license and version. | Store `sourceUrl`, `licenseUrl`, `licenseNote`, original file names and checksums. |
| **Mockup View** | One photo/angle: base layers, output size, sort order, `kind` (front, angled, detail, model). | Fields from the pilot: `subjectBox` (crop), `mirror` support, `colourFills` (mask + blend per recolourable region: background, body, inside, handle). |
| **Mockup Surface** (new, replaces the `layers` JSON array items) | One printable region inside a view: print area key, mm window, UV map file, mask, shading, highlights, curves LUT, fit metrics. | A view can have several surfaces (two tumblers in one photo; shirt panels). Keeps the UV map and its provenance as its own record. |
| **Generated Mockup** | One rendered image: artwork version × view × side × sample values, `inputHash`, status, file. | Store calibration metrics per view (once) and render time per image. |
| **Mockup Gallery** | Ordered list of generated mockups for a listing; first image is the Shopify featured image. | A gallery is a selection, not a render: reorder or hide without re-rendering. |

### 4.2 Separation rules

1. **Mockup templates are separate from production templates.** `CustomizerTemplate` / `TemplateConfig` (print geometry used by the order render job) never references mockup data. Mockup tables reference `PrintArea`, never the other way round.
2. **Mockup images are never production files.** Generated mockups are stored as `StoredFile(kind = studio_mockup_render)`. The print pipeline only accepts `ArtworkFile` masters and order renders. A guard in the order render job rejects any file whose kind starts with `studio_mockup`.
3. **Licensed sources stay private.** PSDs are not uploaded to the server at all. Template packages (UV maps and layers) go to private R2 with signed access for the worker only. Only flattened renders are pushed to Shopify, and only after review.

### 4.3 Engine split

| Step | Where | Runs | Tech |
|---|---|---|---|
| Template preparation (PSD → package) | Admin's machine (CLI) | Once per view | Pilot: Python psd-tools. Production option: port to Node with `ag-psd` so the whole repo stays on one runtime. Either way it never runs in the web service. |
| View editor fallback (no PSD, own photos) | Studio admin UI | Once per view | Drag 4 corners or a mesh over the photo; the server converts it to the same UV map |
| Render | Railway worker, `render_mockup` job in the existing Postgres queue | Per artwork × view | sharp + typed-array loops (pilot code is the reference). About 1 s per view. The pilot process peaked at about 870 MB RSS rendering 8 images at 4000 × 3000 with full-size PNG masters kept in memory; the production job should render one view at a time and work at the output size, and must be measured against the worker's memory limit |
| Upload to Shopify | Existing publishing step | After review | Only `GeneratedMockup` files approved in the gallery |

### 4.4 Data that each MockupSurface stores (from the pilot)

```jsonc
{
  "printAreaKey": "wrap",
  "windowMm": { "x": 0, "y": 0, "w": 129, "h": 96.4 },  // which part of the print area faces the camera
  "fit": "width",                                       // scale rule into the surface
  "artboardPx": { "w": 2150, "h": 1550 },
  "uvMap": { "fileId": "…", "box": { "x": 1106, "y": 619, "w": 1744, "h": 2085 }, "encoding": "uint16-pairs" },
  "maskFileId": "…",
  "shading": { "fileId": "…", "blend": "multiply", "clipToArtwork": true },
  "highlights": { "fileId": "…", "blend": "screen" },
  "curvesLut": [ /* 256 */ ],
  "fitReport": { "model": "cylinder+grid", "alphaRms": 0.129, "calibrationPsnrDb": 30.3 }
}
```

### 4.5 Proposed next steps (need approval)

1. Draw the handle mask for the 4 mug views and add per-variant colour fills (Black, Navy), then rerender.
2. Confirm the visible-half convention on the first PrintDoors proof and set `windowMm` per view.
3. Decide the template-prep runtime (keep Python CLI, or port to Node `ag-psd`).
4. Then implement the engine in the app behind `STUDIO_ENABLED` (Milestone 1 in `IMPLEMENTATION_ROADMAP.md`), starting with the generic UV-map renderer and the `render_mockup` job, using the pilot output as golden test images.
5. Repeat the template step for the tumbler pack (custom mesh warp, simpler than the cylinder) to prove a second warp source.
