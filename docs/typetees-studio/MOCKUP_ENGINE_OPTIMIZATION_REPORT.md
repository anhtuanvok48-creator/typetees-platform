# Mockup engine: Milestone 1.1 optimization report

Branch `feat/studio-mockup-engine`, development only. Nothing was deployed, migrated, connected to Shopify, or merged.

## Summary

- **Peak memory per render dropped 18–24%** (461–535 MB → 377–414 MB). **Batch peak dropped 22%** (658 MB → 513 MB). With the optional lean libvips settings, batch peak drops 29% (468 MB).
- **Visual quality is unchanged, and this was measured rather than judged by eye.** All 36 benchmark outputs are byte-for-byte identical to the baseline JPEGs (4 single scenarios plus a 32-render batch). Output stays 2048×2048.
- **Speed is unchanged:** 338 ms average render in batch, against 347 ms before.
- `npm run check` passes: 19 test files, 162 tests (33 in the mockup engine, 8 of them new), plus typecheck, lint, build and theme checks.
- The production artwork `docs/product-launch/design/3-mug/production/wrap.png` has the same SHA-256 before and after the work. The licensed PSDs and template packages were only read.

The 680 MB figure quoted for Milestone 1 came from the `studio:mockups` CLI, which also loads fonts and runs resvg for personalization. To compare fairly, this report measures the engine on its own with a dedicated harness, run against the same code before and after the change.

## Test conditions

| | |
|---|---|
| Machine | Apple M5 (Mac17,3), 16 GB, macOS (Darwin 25.6) |
| Runtime | Node v26.14.0, sharp 0.35.6, default libvips settings unless stated |
| Templates | Mockups Design MD1231 ceramic mug, `mug-view-1..4` packages (4000×3000 canvas), local and not committed |
| Master | `3-mug/production/wrap.png` (4429×1897), read only. The personalized master is rendered once to the scratchpad ("MAIN CHARACTER ENERGY / MAYA") |
| Harness | `npm run studio:benchmark -- --templates <dir> --masters <dir> --out <dir>` (`scripts/studio/benchmark-mockups.ts`) |
| Single scenarios | Each run in a fresh child process (cold: load view, then render once), 3 runs each. Peak RSS = max `resourceUsage().maxRSS` |
| Batch | One process, 32 renders: 4 views × 2 sides × (white, black, navy, personalized navy). One view held in memory at a time. Concurrency 1 |

The four scenarios: **white** is view 1, left panel. **black-two-tone** is view 2, right panel (mirrored). **navy-two-tone** is view 3, left panel. **personalized-navy** is view 1, right panel, with the personalized master.

## Where the memory went (measured before changing anything)

The baseline was profiled stage by stage on view 2:

| Stage | RSS | Main holders |
|---|---|---|
| Node + sharp loaded | ~85 MB | Runtime, libvips |
| After `loadView` | 351 MB | Background RGB 36 MB, highlights RGBA 48 MB, shading RGBA 48 MB, UV map 43 MB, 3 masks at 12 MB each. All full canvas (4000×3000), 211 MB in typed arrays |
| Peak during render | 532 MB | Full-canvas RGB composite 36 MB, a second copy from `flop` for mirrored sides 36 MB, the decoded RGBA master 33 MB, the artboard, plus libvips decode and encode buffers |

Three findings:
1. Most of the canvas is never exported. The output is a 3000×3000 square crop, and the subject covers much less than that.
2. The layers are mostly empty. For example, shading is opaque only on the mug body, and highlights are black (a no-op under Screen) outside the mug.
3. Masks were already single channel, so the proposal to "use single-channel masks" was already done and gave nothing further.

Turning off the libvips cache alone saved only about 20 MB. The JS-side buffers were the real cost.

## What changed

All changes are in `app/studio/mockup/raster.ts` and `render.server.ts`. The blend maths is untouched.

1. **Composite only the exported square.** `sourceRegion(view, mirrored)` maps the side's square crop back into un-mirrored canvas coordinates. The canvas buffer is that square, so mirroring no longer forces a full-canvas composite and crop.
2. **Crop layers while decoding.** `loadView` asks sharp to `extract` the export region (the union of the side crops) during decode, so no full-size copy of the background, highlights or masks is ever made in JS.
3. **Trim layers by blend role.** `significantBounds(raster, role)` keeps only pixels that can change the result. Masks need value > 0. Screen layers need alpha > 0 and a non-black colour. Multiply layers need alpha > 0 and a non-white colour. A layer with nothing left is dropped (`null`).
4. **Crop the UV map to its non-empty cells** inside the region (`cropUv`). The surface mask and shading are then cropped to that UV box, because they only act where artwork is drawn.
5. **Use patches instead of full-canvas rasters.** `multiplyFill`, `drawSurface` and `screenLayer` take `Patch {x, y, raster}` and work on the overlap only.
6. **Flip in place and drop the raw master.** `flopInPlace` replaces the second buffer that `flop` allocated. `prepareArtboard` lets sharp crop and resize straight from the encoded master and decodes the whole master only when a window crosses the wrap seam.
7. **Release resources early.** The decoded full layers go out of scope as soon as they are cropped. Artboards are cleared right after compositing. The batch harness keeps one view loaded at a time.
8. **Keep concurrency at 1.** Renders run one after another. Optionally, `STUDIO_SHARP_LEAN=1` (benchmark only) applies `sharp.cache(false)` and `sharp.concurrency(1)`.

The input hash is unchanged in definition: every asset is still hashed, including layers that turned out empty.

**Considered and not done: compositing at 2048 px instead of the native 3000 px.** That would mean resampling the shading, highlights and UV map before blending, which changes pixels (softer shading edges and different warp sampling). It would break the "no quality regression" rule, so the composite stays at native resolution and is downscaled once at the end with Lanczos, exactly as before.

After optimization (view 2): loaded layers take about 121 MB instead of 211 MB, and peak drops from 532 MB to 411 MB.

## Benchmark

### Single render, cold process (max of 3 runs for RSS, average for time)

| Scenario | Peak RSS before | Peak RSS after | Change | Render avg before → after | Render max before → after | Load avg before → after | File size |
|---|---|---|---|---|---|---|---|
| white | 469.3 MB | 377.3 MB | −92 MB (−19.6%) | 323 → 340 ms | 330 → 348 ms | 268 → 289 ms | 246,954 B (same) |
| black-two-tone | 534.6 MB | 414.1 MB | −121 MB (−22.5%) | 451 → 439 ms | 464 → 441 ms | 376 → 392 ms | 274,896 B (same) |
| navy-two-tone | 461.1 MB | 377.6 MB | −84 MB (−18.1%) | 342 → 336 ms | 346 → 337 ms | 261 → 279 ms | 201,177 B (same) |
| personalized-navy | 493.4 MB | 377.3 MB | −116 MB (−23.5%) | 411 → 377 ms | 414 → 378 ms | 268 → 284 ms | 299,344 B (same) |

"Render" is `renderMockup` (prepare, composite, encode). "Load" is `loadView`, which is done once per view and cached for its variants. Loading got about 20 ms slower because of the bounds scan. That cost is paid once per view.

### Batch of 32 renders in one process

| | Before | After | After + lean libvips |
|---|---|---|---|
| Peak RSS | 658.4 MB | **513.0 MB (−22.1%)** | 467.7 MB (−29.0%) |
| RSS after each render, max | 608.5 MB | 469.2 MB | 404.4 MB |
| RSS after each render, min | 420.3 MB | 326.7 MB | 306.1 MB |
| Render avg | 347 ms | 338 ms | 366 ms |
| Render max | 409 ms | 406 ms | 443 ms |
| Total wall time | 12.4 s | 12.2 s | 13.2 s |
| Output size avg | 242,115 B | 242,115 B | 242,115 B |

## Quality comparison

Method: each output of the optimized engine was compared byte for byte (`cmp`) with the matching baseline output, then decoded and diffed per pixel.

| Check | Result |
|---|---|
| Identical JPEG files | **36 of 36** (4 single + 32 batch) |
| Max per-pixel difference (decoded) | **0** in all 4 single scenarios |
| Output dimensions | 2048×2048 in every case |

Because the outputs are identical, there is no change in artwork sharpness, text readability, colour, mask boundaries, handle rendering, shading and highlights, or artwork position and proportions.

Side-by-side sheet (before | after | |diff| ×16): `docs/typetees-studio/pilot-mug/mug-engine-optimization-compare.jpg`.

The unit suite also has a regression test, "matches a reference render composited on the full canvas". It re-implements the pre-optimization pipeline (full-canvas layers, composite, flop, crop, encode) and checks for a max difference of 0 on both sides, with every layer type taking part.

## Tests

- `npm run check` (root): passed (exit 0). It covers ds:check, prisma validate, typecheck, lint, 19 test files with 162 tests, build, theme check (70 files) and extension check (4 files).
- Mockup engine: 33 tests, 25 existing (adapted to the patch API) and 8 new:
  - significant bounds by blend role;
  - crop, intersect and `toPatch`;
  - UV crop;
  - cropped versus full-layer pixel equality;
  - `flopInPlace`;
  - export region per side;
  - cropped `loadView` contents, with empty layers dropped and still hashed;
  - full-canvas reference render equality.

## Remaining limitations

1. **Peak is still about 380–415 MB for one cold render and about 510 MB for a batch.** Roughly 85 MB of that is Node and libvips baseline. The rest is native-resolution layers (background 27 MB, highlights 36 MB and UV 25 MB on view 2) and libvips decode and encode buffers. A Railway worker should get **at least 1 GB** to allow headroom. Bring that down further only with the options below.
2. **Highlights barely shrink on this template.** Its screen layer has non-black pixels across most of the export square. Storing it as premultiplied RGB (3 channels) would save about 9 MB per view. That is a small gain and was not done.
3. **The background is held decoded while a view is cached.** Decoding it per render would save about 27 MB, but adds about 60 ms per render.
4. **Two template flaws, already present before this work, are visible in both before and after:**
   - view 1 shows a thin blue artwork edge next to the handle;
   - view 3 shows small artwork marks at the left edge of the body.
   Both come from the UV fit at the silhouette boundary in the extractor, not from this milestone. They should be fixed in the template extraction (erode the UV-valid area by 1–2 px at the handle side) before customer-facing use.
5. The visible-half convention for the mirrored side still needs confirming on the first PrintDoors proof, as noted in Milestone 1.
6. The measurements are from one Apple Silicon Mac. Linux on Railway will differ somewhat, mostly in allocator behaviour, so re-measure there before setting final limits.

## Recommendation for the next milestone

1. Fix the two template edge flaws in `extract_mug_template.py`, regenerate the four packages and re-verify against the creator previews. This is small and local.
2. Then Milestone 2 as already proposed, after approval: DB tables (MockupTemplate, MockupView, MockupSurface, GeneratedMockup), the `Design.templateSnapshot` fix in a reviewed migration, and a `render_mockup` worker job. Run one view per job, `sharp.cache(false)`, concurrency 1, a 1 GB worker, and private R2 storage of results by input hash.
3. Re-run `npm run studio:benchmark` on the Railway worker image, without deploying it to production, before choosing the instance size.
