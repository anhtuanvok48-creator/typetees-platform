# Typetees Studio: Mockup rendering design

Status: PROPOSAL. Nothing implemented.

## 1. Mockups are not production files

| | Production file | Mockup |
|---|---|---|
| Purpose | What the supplier prints | What the shopper sees |
| Source of truth | `PrintArea` (verified supplier dimensions, DPI, bleed) + artwork master | `MockupView` (photo + masks + warp + shading) |
| Pipeline | existing `print.server.ts` (resvg → PNG with pHYs, PDF at physical size) | new `mockup-engine` (sharp + raw-pixel warps) |
| Accuracy | Must be exact | Must be convincing; small distortion is fine |
| May use AI | **No** | Not for the pilot. If ever used, only for backgrounds/props, never to stand in for the printed surface or for production files |

The mockup engine only *reads* production masters (downscaled). It never writes to them. A mockup can't be "fixed" by editing the production file, and a production file is never derived from a mockup.

## 2. Technology evaluation

| Technique | Available today? | Verdict |
|---|---|---|
| **sharp** (0.35.6 installed) | Yes | Core: decode, resize, extract, `composite()` with blend modes (`multiply`, `screen`, `overlay`, `dest-in` for masks), `affine()`, `raw()` buffers, JPEG/WebP output. sharp has **no perspective or displacement operation** (only `affine`, verified against the 0.35.x API listing). |
| **SVG compositing via resvg** (installed) | Yes | Good for flat placement, text, clip paths; already used for print. Cannot do perspective or displacement. Keep for flat-lay previews and production. |
| **Canvas** (`@napi-rs/canvas` or `node-canvas`) | Not installed | 2D canvas transforms are affine only. Adds a native dependency for little gain over sharp. Not recommended. |
| **Perspective (homography)** | Not installed | Implement a small pure-TS module: solve the 3×3 homography from 4 point pairs, inverse-map every output pixel with bilinear sampling over a sharp `raw()` RGBA buffer. ~150 lines, unit-testable. (The `homography` npm package does projective and piecewise-affine warps in Node and is an alternative to evaluate, UNVERIFIED for our buffers.) |
| **Mesh / grid warp** | — | Same module: a control grid (e.g. 6×8 points) with bilinear interpolation per cell. Handles fabric drape, folds, sleeves and curved cases. |
| **Cylindrical mapping** | — | Analytic: for a mug/tumbler view, map output x to angle θ on the cylinder, then to u on the wrap; taper for tumblers. Exact and cheap. |
| **Displacement maps** | — | Pure TS: offset sample coordinates by `(gray − 128) × scale` from a per-view grayscale map, before sampling. Gives fabric texture and fold distortion. |
| **Masks / alpha** | sharp | `dest-in` composite with a grayscale mask; feathered masks drawn by the asset preparer. |
| **Shading / highlights** | sharp | `multiply` with a shading map (shadows extracted from a white blank photo), `screen` with a highlight map (gloss on mug, phone case). |
| **OpenCV (wasm or native)** | Not installed | `warpPerspective`/`remap` are fast and robust, but wasm builds are large and native builds complicate the Docker image. Fallback only if pure-TS warps are too slow. |
| **3D rendering** (Blender headless, three.js + headless GL) | No | Heavy, needs GPU/CPU time and new infra. Not justified for the six categories. Revisit only for animated/360° views. |

**Decision:** sharp for I/O and compositing + an in-house pure-TypeScript warp module (`homography`, `mesh`, `cylinder`, `displace`) operating on raw RGBA buffers. No new native dependency, no new service. Runs in the existing worker.

Performance budget: output 2048 px (Shopify's recommended square size). Per layer the warp touches ≤ 4.2 M pixels; pure-TS inverse mapping with bilinear sampling runs in the order of 100–400 ms per layer on one vCPU (estimate, to be measured in Milestone 1). Peak memory per job: a few raw RGBA buffers of 16 MB each, so ~100–150 MB. Process one view per job with `sharp.concurrency(1)`.

## 3. Render pipeline for one view

```
inputs: MockupView, ArtworkFile masters (per area), optional sample personalization
for each layer in view.layers (bottom → top):
  1. source   = area master (or pattern tile), downscaled to the layer's needed size
                + personalization drawn with the existing renderLayers()/zones (same as print)
  2. warped   = warp(source, layer.warp)            # homography | mesh | cylinder | none
  3. warped   = displace(warped, layer.displacement) # optional
  4. masked   = warped ∘ dest-in(layer.mask)
  5. shaded   = masked × multiply(layer.shading) ⊕ screen(layer.highlight)
  6. canvas   = composite(canvas, shaded, layer.blend ?? "over")
canvas = composite(base photo below, all layers, view.overlay on top)
encode JPEG/WebP at view.output, store as StoredFile(kind=studio_mockup_render)
inputHash = sha256(engineVersion, view JSON, file shas, sample values)
```

The base photo is a **white or light-grey blank** so the shading map can be extracted from it; the colour of the garment comes from the artwork.

## 4. MockupView.layers schema (JSON)

```jsonc
{
  "areaKey": "front",                 // PrintArea.key whose master is drawn
  "source": { "crop": [0, 0, 1, 1] }, // optional sub-rectangle of the area (fractions)
  "warp": {
    "type": "mesh",                   // none | affine | homography | mesh | cylinder
    "points": [[x,y], ...],           // homography: 4 corners TL,TR,BR,BL in view px
    "grid": { "cols": 6, "rows": 8, "points": [[x,y], ...] }, // mesh
    "cylinder": { "cx": 1024, "radiusPx": 610, "top": 400, "bottom": 1500,
                  "taper": 0.0, "visibleFrom": -70, "visibleTo": 70, "wrapOffset": 0.5 }
  },
  "maskFileId": "…",                  // grayscale, view size
  "shadingFileId": "…",               // multiply, view size
  "highlightFileId": "…",             // screen, optional
  "displacementFileId": "…",          // grayscale, optional
  "displacementScale": 6,             // px at view size
  "blend": "over",
  "opacity": 1
}
```

Validated by a parser in `app/customizer/`-style pure code (`app/studio/mockup-schema.ts`), with limits (max 8 layers per view, max 12×12 mesh, view ≤ 4096 px).

## 5. Required view types

| Kind | Typical warp | Notes |
|---|---|---|
| Flat-lay | none/affine (stickers), mesh (shirts) | Top-down product on a surface |
| Front / back | mesh (garments), homography (cases) | Product facing camera |
| Angled | homography (flat goods), cylinder (drinkware), mesh (garments) | 3/4 view |
| Model photography | mesh + displacement + shading, several layers per photo | Arms/hair in `overlayFileId`; requires a model release |
| Detail | homography or mesh at high zoom | Collar, chest badge, print texture; source cropped from the master at full DPI |

## 6. Technique per category

| Category | Production template (verified data needed) | Mockup techniques | Difficulty |
|---|---|---|---|
| **Skateboard Stickers** (PD 7066) | Sheet 11.4×8.3 in at 300 dpi, die-cut lines | Flat-lay: alpha composite + drop shadow + white die-cut border from the alpha channel (sharp). Angled on board/laptop: homography per sticker. Detail: crop. | Low |
| **Hawaiian Shirt** (PD 2254) | 5 panels (front, back, 2 sleeves, collar) at 150 dpi; sizes UNVERIFIED | Each visible garment region = one layer with its own mask: front-left, front-right (the button placket splits the front panel), back, sleeves, collar. Mesh warp for drape, displacement for folds, multiply shading, overlay for buttons. Pattern continuity across seams is only approximate in mockups (acceptable). Model shots: 4–6 layers each. | **High** |
| **Ceramic Mug** (PD 2891) | Full wrap at 500 dpi | Cylinder mapping (front, left-handle, right-handle views), handle in overlay, inner rim from base photo, multiply shading + screen gloss. Two-tone (black/navy) variants: one base photo per colour or a tinted handle mask. | Medium |
| **Insulated Tumbler** (PD 6796) | Full wrap | Cylinder with taper (truncated cone), lid in overlay, metallic highlight via screen. | Medium |
| **Phone Case** (PD 4239, iPhone 17 silicone) | Back print area | Homography (flat back, angled), mask for camera bump and rounded corners, subtle displacement at edges, screen gloss (or none for silicone). | Low–Medium |
| **AirPods Case** (PD 147, gen 1/2) | Front print area | Homography + mild mesh for the rounded body, mask for hinge/LED, shading. Small area, low resolution needed. | Low–Medium |

## 7. Asset preparation (per view, done once per mockup pack)

1. Licensed base photo of a **blank** product (white/light). Record licence in `MockupTemplate.license`.
2. Mask per surface region (PNG, grayscale, feathered edges).
3. Shading map: desaturate the blank, levels so the fabric's mid-tone = white, keep shadows (multiply); optional highlight map.
4. Displacement map: blurred grayscale of the fabric folds.
5. Warp control points set in the Studio mockup view editor (drag 4 corners or a mesh over the photo, live preview with a checkerboard test artwork).
6. Test render with a calibration artwork (grid + numbered cells) to check orientation, mirroring and seams. Store the calibration result as the view's acceptance image.

Masks and maps are produced in an image editor by whoever prepares the pack (manual for the pilot). Automatic mask extraction is out of scope.

## 8. Customizer stage vs. gallery

- **Gallery** (Shopify product media): all views with `usedForGallery`, rendered with the artwork and, for personalizable artworks, a sample value (e.g. initials "JLR"), clearly a sample.
- **Customizer stage**: the existing storefront preview draws the design into a flat box on a photo (`renderMockupSvg`). For the pilot one view per personalized area is marked `stageAreaKey` with a `stageBox`; Studio renders that view **without** the personalized text as the stage image, so the live text sits on top. Perspective-correct live preview in the browser is a later Customizer enhancement (CUSTOMIZER_INTEGRATION.md §7).

## 9. Caching, storage and cost

- `inputHash` dedupes renders; changing one view re-renders only that view.
- Per artwork: ~6 views × ~0.4–0.8 MB JPEG ≈ 4 MB in R2 + the same pushed to Shopify. 100 artworks ≈ 0.4 GB → about $0.01/month on R2 at its standard storage price; Shopify media hosting has no extra charge.
- CPU: one artwork × 6 views ≈ under a minute of worker time (estimate). Negligible on Railway, but the worker's RAM ceiling and the trial credit are the real limits.

## 10. Testing

- Unit: homography solve (known point pairs), mesh interpolation, cylinder mapping (θ↔u round trip), displacement bounds, layer schema parser limits.
- Golden images: render the calibration artwork onto each pilot view; compare to a stored reference with a perceptual tolerance (pixelmatch-style threshold) to catch regressions.
- Performance test: 2048 px view with 6 layers under a time and memory budget in CI.
