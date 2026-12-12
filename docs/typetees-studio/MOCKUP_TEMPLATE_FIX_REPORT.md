# Mockup template fix report (Milestone 1.2)

Branch `feat/studio-mockup-engine`, development only. No database, schema, migration, R2, Shopify, deploy, push or merge.

## Summary

Both defects are gone. They were fixed in the template extraction step (`tools/studio-mockup-pilot/extract_mug_template.py`), not by retouching output images:

1. **View 1, thin blue line next to the handle.** Fixed by fading the artwork out at the cylinder limbs. The fade is applied in the template's design mask.
2. **View 3, small marks on the left edge.** Fixed by cleaning the derived handle colour mask, so it no longer tints strips of the mug body edge.

What did not change:
- The engine code, the UV warp maps (`uv.bin`) and the background, shading, highlights and inside masks are byte-identical.
- Output is still 2048×2048.
- Artwork scale and position are unchanged.
- Rendered **lossless**, all 32 view/side/colour combinations are pixel-identical outside a 6 px band around the edited mask pixels. Only 0.4–1.4% of each image changed, all of it at the mug's left and right edges or on the body-edge strips that were tinted by mistake.
- The production artwork, the licensed ZIP and the four PSDs have the same SHA-256 as before.

## Cause of each defect

### Defect 1: blue line next to the handle (view 1, left panel)

The 225 mm wrap master has two designs: Daily Mood Club at 19–94 mm and the blue Today's Mood panel at 121–219 mm. The left-panel side shows the window 0–129 mm, so the window's last 8 mm (121–129 mm) are the start of the blue panel.

The pack's smart object maps that 129 mm window across the whole visible width of the cylinder. Near the right silhouette, the surface turns away from the camera. I measured on the UV maps of all four views that one canvas pixel there covers 4–5× more artwork than at the centre (the foreshortening falls to 1/4 of the centre value at u ≈ 0.91, and below 1/5 past u ≈ 0.93).

The blue panel starts at u = 121/129 = 0.938, so its 8 mm were squeezed into a sliver of about 10 px along the edge. At the very edge, the warp inversion also produced single cells that collapse a whole u range (for example u jumps from 0.938 to 0.993 in one pixel). These were point-sampled, which gave the jagged, thicker top of the line.

The same effect softened the right border of the blue panel at the far edge on the right-panel side (see the last row of the comparison image).

### Defect 2: marks on the left edge (view 3, black and navy only)

The pack masks the mug's inside, but not its handle. The extractor derives the handle mask as the Mug fill mask minus the UV-mapped body (grown 6 px) minus the inside. The edge of the UV-mapped body is jagged from row to row: in view 3 it starts at x = 178, 191 or 194 within a few rows. Where it fell short of the real silhouette by more than the 6 px growth, strips of the body edge stayed in the handle mask and were tinted with the handle colour.

That is why the marks show only on black and navy mugs, and why the white render was clean. The same kind of strips existed in every view: 10–16k px per view, including a long diagonal strip along the left body edge in view 2 and one in view 4. They were mostly too thin or too faint to notice.

## The fixes (extraction level)

`tools/studio-mockup-pilot/extract_mug_template.py`:

- **Limb fade.** Added `LIMB_FADE = (0.065, 0.095, 0.905, 0.935)` with `limb_fade()` and `apply_limb_fade()`. The design mask is multiplied by a smoothstep over u:
  - full opacity for u 0.095–0.905 (12.3–116.7 mm of the 129 mm window);
  - a ramp to zero over 0.065–0.095 and 0.905–0.935;
  - hidden at the outermost 8.4 mm on each side.
  
  The bands come from the foreshortening measured on the four UV maps: 1/4 of the centre value at u ≈ 0.09 / 0.91 in every view. The engine already multiplies artwork alpha by this mask, so no code change was needed. Artwork scale and position are unchanged. Only the strongly foreshortened limb bands go transparent, and the mug photo shows through there as plain glaze.
- **Handle mask cleanup.** Added `handle_mask()`. After the subtraction, the mask is morphologically opened (disk radius 8, removing strips narrower than about 17 px). Only components of at least 25% of the largest are kept, which is the handle in every view. The result is grown back by the same radius plus 2 px and multiplied with the original soft mask, so the handle keeps its own antialiased edge.
- **Repair mode.** Added `--repair <psd> <package>`. It rewrites only `design-mask.png`, `fill-inside.png` and `fill-handle.png` from the PSD masks and the package's existing `uv.bin`, without redoing the warp fit. Full extraction uses the same functions.
- **Tests.** Added `tools/studio-mockup-pilot/test_template_fixes.py`, synthetic self-tests:
  - fade bands, monotonicity and symmetry;
  - the fade applies only to valid cells inside the UV box, and its input is not modified;
  - the jagged-body strip is removed while the handle is kept.

Template files regenerated (local, git-ignored, never committed):

| File | SHA-256 before (prefix) | After (prefix) |
|---|---|---|
| mug-view-1/design-mask.png | 2bf01258538e | 97b5e727e3e5 |
| mug-view-1/fill-handle.png | b086a22088af | ea3db2273f8a |
| mug-view-2/design-mask.png | 74018275cac8 | b2b4045a7852 |
| mug-view-2/fill-handle.png | 0c6160c33483 | 70fd447835db |
| mug-view-3/design-mask.png | ab7769b35642 | 20678706b810 |
| mug-view-3/fill-handle.png | 99cb680b0f0c | c7b0c9ec5546 |
| mug-view-4/design-mask.png | 77297cf476ad | a28222bd2f52 |
| mug-view-4/fill-handle.png | be3149bf36a4 | 0303aeb3373b |

Every other package file, including `uv.bin`, `background.png`, `shading.png`, `highlights.png`, `fill-inside.png` and `view.json` in all four views, was checked to be byte-identical.

## Before and after

`docs/typetees-studio/pilot-mug/mug-template-fix-compare.jpg` shows four rows: White view 1, Black two-tone view 2, Navy two-tone view 3, and Personalized navy (view 1, right panel). Each row has before, after, and nearest-neighbour zooms of the boxed area.

- **White, view 1:** the blue line next to the handle is gone. The handle, the rim and the DAILY MOOD CLUB artwork are unchanged.
- **Black, view 2:** the panel, dashes and star are unchanged. The black handle and inside are unchanged.
- **Navy, view 3:** the marks along the left edge are gone. The star and text next to them are unchanged.
- **Personalized, view 1 right panel:** "MAIN CHARACTER ENERGY / MAYA" is unchanged. At the far right silhouette, the panel border no longer breaks into a jagged sliver; it fades out over the last few pixels.

## Checks

**Renders.** All 4 views × 2 sides × (White, Black, Navy, Personalized navy) were rendered (32 renders), plus the 4 single scenarios, from the same masters as Milestone 1.1. All outputs are 2048×2048.

**Exact comparison.** The engine encoder was swapped for lossless PNG through a dev-only shim that is not committed, and before and after were rendered from the old and new packages:

| | Result |
|---|---|
| Pixels changed per image | 0.39–1.43% |
| Changed pixels more than 6 px away from an edited mask pixel | **0 in all 32 renders** |
| Max difference at the edits | up to 221 levels (the removed line and strips themselves) |

So nothing outside the limb bands and the removed strips moved: artwork position and proportions, text, colours, the handle body, shading and highlights are untouched. In the normal JPEG output, a few isolated 8×8 blocks elsewhere differ by up to 14 levels. That is mozjpeg's trellis quantization reacting to the edited blocks, not an image change.

**Visual check.** At zoom, the blue line (view 1) and the edge marks (view 3) are no longer present. The handle colour still covers the whole handle in views 1–4.

**Benchmark after the fix (same machine).**

| Measure | Value |
|---|---|
| Single render | 329–414 ms |
| Peak RSS | 372–407 MB |
| 32-render batch | 332 ms average, 535 MB peak |
| File sizes | 198–299 KB |

These are in line with Milestone 1.1.

**Tests.**

| Test | Result |
|---|---|
| `npm run check` (root) | Exit 0: 19 test files, 162 tests, plus typecheck, lint, build, theme check (70 files) and extension check (4 files) |
| Mockup engine tests | 33 of 33 |
| `test_template_fixes.py` | 3 of 3 |

## Originals untouched (SHA-256)

| File | SHA-256 (before = after) |
|---|---|
| docs/product-launch/design/3-mug/production/wrap.png | 3cbb4a1da5e1c11a624c021b4a9e20ef1820b1df3822dcbeb9fc8dec99621819 |
| MD1231_Clean_Mug_Mockup.zip | 754941710023a8bdae6b6e50ce528b9eb6c416af69f4a1a4c3d18db153acf95e |
| Mug_Mockup_1.psd | c5ae20953c787447bf654aa235f4c953a063786825bf299c9310a9cf170a1d00 |
| Mug_Mockup_2.psd | 3adbe7e844223d2c02d816afc1cc7139d91764d73dade1270c32157f20e24364 |
| Mug_Mockup_3.psd | f000d45bda3820c6f6a4e9031e869ba69ca705696bc08015aa7b200edf654cee |
| Mug_Mockup_4.psd | f71f1e29bde7fab5ef42c9b850129d78c53807aea01d90ca77c14fcd553fdd65 |

The PSDs are only read (psd-tools). The extractor never writes to them.

## Notes and limits

- **The limb fade hides the outermost 8.4 mm of each window.** Real artwork there was visible only as a sliver anyway. A design element placed right at the edge of a 129 mm window will fade out at the silhouette. For the left panel, the hidden band (0–8.4 mm and 120.6–129 mm) is blank in this design. For the right panel, the outer 6 mm of the panel border at the edge fade out.
- **The line in defect 1 was real geometry under the current window assumption,** not a warp bug: the left window includes the first 8 mm of the right panel. Whether that panel edge would show on a real mug depends on the visible-half convention, which still has to be confirmed on the first PrintDoors proof (see MUG_MOCKUP_PILOT.md §2.4). If the proof shows a narrower visible arc, the windows should change, and the fade bands can stay.
- These are dev tools. The regenerated packages stay in the git-ignored `brand/mockup-assets/` folder.
