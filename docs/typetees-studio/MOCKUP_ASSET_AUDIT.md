# Mockup Asset Audit

Status: audit of every file in `brand/mockup-assets/` on 2026-12-12. Original ZIP and PSD files were not modified: each ZIP was extracted to a temporary working folder outside the repo, and SHA-256 checksums of the ZIPs were identical before and after the work. No file was uploaded anywhere.

Sources and license terms are researched in `FREE_MOCKUP_ASSET_RESEARCH.md`. The Ceramic Mug pilot built on this audit is in `MUG_MOCKUP_PILOT.md`.

## 1. What is in the folder

| Category | Folder | Pack | Original file | Bytes | Verdict |
|---|---|---|---|---|---|
| Ceramic Mug | `ceramic-mug/mockups-design-glossy-white-ceramic-mug/` | Glossy White Ceramic Mug (MD1231) | `MD1231_Clean_Mug_Mockup.zip` | 229,974,087 | **Approved for the pilot** |
| Insulated Tumbler | `insulated-tumbler/mockups-design-free-tumbler/` | Free Tumbler (MD585) | `MD585_Free_Tumbler_Mockup.zip` | 84,548,546 | Usable, shape differs (see 3.2) |
| Skateboard Stickers | `skateboard-stickers/mockups-design-square-sticker-collection/` | Square Sticker Collection (MD860) | `MD860_Square_Sticker_Mockup.zip` | 63,013,069 | Usable for square stickers only |
| Skateboard Deck | `skateboard-deck/mockups-design-free-skateboard/` | Free Skateboard (MD339) | `MD339_Free_Skateboard_Mockup.zip` | 114,512,481 | **Not a sticker mockup.** Deck only (see 3.4) |
| Hawaiian Shirt | `hawaiian-shirt/mockupnest-free-short-sleeve-shirt/` | (empty) | none | 0 | **No approved asset.** See 3.5 |
| Phone Case | none | none | none | 0 | No asset |
| AirPods Case | none | none | none | 0 | No asset |

Change made during the audit: the skateboard deck pack was moved out of `skateboard-stickers/` into its own `skateboard-deck/` folder, with its `LICENSE-SOURCE.md`. Skateboard Deck is not one of the six approved product categories; the pack is kept only as a reference and as a possible "sticker on a board" backdrop, never as a sticker mockup.

## 2. License summary (all four packs)

All four packs come from Mockups Design (https://mockups-design.com/license/), downloaded directly from the creator, with no account. Each ZIP contains the creator's license PDF (`!MD_Licence.pdf`, `MD_Licence.pdf` or `license.pdf`).

| Question | Answer |
|---|---|
| Commercial use of finished images | Allowed, including product listings |
| Attribution | Not required |
| Store PSD files internally | Allowed (private storage only: local disk or private R2) |
| Redistribute PSD/TIF (repo, public URL, email, stock sites, Shopify upload of the PSD) | **Forbidden** |
| Rendered, flattened output (JPG/PNG/WebP) | Allowed on our store and marketing |
| Derived layer exports (background, shading, UV map) | Treated like the PSD: private only, never published |
| Automated artwork placement in an internal tool | No clause against it. Allowed as long as the templates are not offered to third parties as a mockup service |

## 3. Per-asset inventory

Technical data below was read from the PSD files themselves (psd-tools 1.11, read only). All PSDs are RGB, 8 bit.

"Automated placement possible" means: the smart object can be found by name, its placed transform and warp can be read, and its content size is known, so a renderer can put any artwork in the same place without Photoshop.

### 3.1 Ceramic Mug: Glossy White Ceramic Mug (MD1231)

Source: https://mockups-design.com/glossy-white-ceramic-mug-mockup/

| File | Canvas | Smart object (visible) | SO content size | Warp | View |
|---|---|---|---|---|---|
| `Mug_Mockup_1.psd` + `.jpg` preview | 4000 × 3000 | `Mockup/Design/Design` (Design.psb) | 2150 × 1550 | Photoshop cylinder (`warpCylinder`) | 3/4 from above, handle right |
| `Mug_Mockup_2.psd` + `.jpg` | 4000 × 3000 | same | 2150 × 1550 | cylinder | Close, tilted about 35° |
| `Mug_Mockup_3.psd` + `.jpg` | 4000 × 3000 | same | 2150 × 1550 | cylinder | Straight front, eye level, handle right |
| `Mug_Mockup_4.psd` + `.jpg` | 4000 × 3000 | same | 2150 × 1550 | cylinder | Floating, slight tilt, handle right |

Layer stack (same in all four views):

1. `Background` photo (grey surface, white mug, shadow).
2. Colour fills in Multiply: `Background`, `Mug`, `Inside` (all white by default, each with its own mask). These recolour the scene, the mug body and the inside.
3. `Mockup` group: `Design` group (masked to the mug body) holding the `Design` smart object and a `Shadows` layer in Multiply clipped to it; `Highlights` in Screen; `Contrast` group with a master Curves (S-curve) and Vibrance +3.
4. Hidden spare copy of the smart object, and a visible `Delete this layer` notice that covers the canvas (the creator's "optimisation" placeholder; it must be hidden before compositing).

| Field | Value |
|---|---|
| Format | Layered PSD, plus a 1600 × 1200 JPG preview per view |
| Smart Object | Yes, one per view, embedded PSB |
| Editable artwork area | About half the mug circumference (wrap-around), body only, handle excluded |
| Blank product | Yes: white mug; scene, body and inside colours editable |
| Model photography | No |
| Automated placement possible | **Yes.** Proven in the pilot: 4 of 4 views |
| Restrictions | No PSD redistribution. Derived layers private. Rendered images may be published |
| Limits for our product | Our mug is **two-tone** (Black or Navy handle and inside). The pack has a mask for the inside but **none for the handle**, so only the inside can be recoloured automatically. A handle mask must be drawn once per view before two-tone renders are accurate. All four views show the handle on the right; the other side is produced by mirroring the scene. |

### 3.2 Insulated Tumbler: Free Tumbler (MD585)

Source: https://mockups-design.com/free-tumbler-mockup/

| File | Canvas | Smart objects (visible) | SO content size | Warp | View |
|---|---|---|---|---|---|
| `Free_Tumbler_Mockup_1.psd` + `.jpg` | 4000 × 3000 | `Project` | 1650 × 1800 | Custom mesh warp (`warpCustom`) | Front, standing |
| `Free_Tumbler_Mockup_2.psd` + `.jpg` | 4000 × 3000 | `Project` | 1650 × 1800 | custom mesh | Tilted |
| `Free_Tumbler_Mockup_3.psd` + `.jpg` | 4000 × 3000 | `Project`, `Project 2` | 1650 × 1800 each | custom mesh | Two tumblers |
| `Free_Tumbler_Mockup_4.psd` + `.jpg` | 4000 × 3000 | `Project` | 1650 × 1800 | custom mesh | Lying, top-down |

| Field | Value |
|---|---|
| Format | Layered PSD + JPG previews |
| Smart Object | Yes (view 3 has two, one per tumbler) |
| Editable artwork area | Body between the lid band and the base band |
| Blank product | Body colour and metal colour editable (default dark brown body, gold metal) |
| Model photography | No |
| Automated placement possible | **Yes, technically.** Photoshop's custom mesh warp is stored as explicit control points, so it can be reproduced exactly (easier than the mug cylinder) |
| Restrictions | Same as 3.1 |
| Limits for our product | Shape is a tapered tumbler with a clear lid (capacity not stated); our PD 6796 must be compared against it before use. Metal bands are gold by default and need recolouring to steel. |

### 3.3 Skateboard Stickers: Square Sticker Collection (MD860)

Source: https://mockups-design.com/sticker-mockups-collection-square/

| File | Canvas | Smart object | SO content size | Warp | View |
|---|---|---|---|---|---|
| `Square_Sticker_Mockup_1.psd` + `.jpg` | 4000 × 3000 | `Design` | 1500 × 1500 | none | Flat, slight paper texture |
| `Square_Sticker_Mockup_2.psd` + `.jpg` | 4000 × 3000 | `Design` | 1500 × 1500 | none | Corner peel (bottom right) |
| `Square_Sticker_Mockup_3.psd` + `.jpg` | 4000 × 3000 | `Design` | 1500 × 1500 | none | Torn edge |
| `Square_Sticker_Mockup_4.psd` + `.jpg` | 4000 × 3000 | `Design` | 1500 × 1500 | none | Large peel |
| `Square_Sticker_Mockup_5.psd` + `.jpg` | 4000 × 3000 | `Design` | 1500 × 1500 | custom mesh | Curled corner |

| Field | Value |
|---|---|
| Format | Layered PSD + JPG previews |
| Smart Object | Yes, one per view |
| Editable artwork area | The whole square sticker face |
| Blank product | Yes |
| Model photography | No |
| Automated placement possible | **Yes.** Views 1 to 4 need no warp (direct placement plus the peel/shadow layers). View 5 uses a mesh warp |
| Restrictions | Same as 3.1 |
| Limits for our product | Square stickers only. Our skateboard stickers are die-cut shapes; peel and tear effects are drawn for a square outline and will not follow a die-cut edge. Usable for a "sticker sheet" or square sticker listing; die-cut stickers need their own flat-lay renders (alpha outline + white border + drop shadow, no PSD needed). |

### 3.4 Skateboard Deck: Free Skateboard (MD339), not a sticker mockup

Source: https://mockups-design.com/free-skateboard-mockup/

| File | Canvas | Smart object | SO content size | View |
|---|---|---|---|---|
| `Free_Skateboard_Mockup.psd` + `.jpg` | 3000 × 2250 | `Design` | 2961 × 738 | Deck bottom graphic, angled |
| `Free_Skateboard_Mockup_2.psd` + `.jpg` | 3000 × 2250 | `Design` | 2961 × 738 | Grip tape top, logo only |
| `Free_Skateboard_Mockup_3.psd` + `.jpg` | 3000 × 2250 | `Design` | 2961 × 738 | Deck bottom, floating |
| `Free_Skateboard_Mockup_4.psd` + `.jpg` | 3000 × 2250 | `Design` | 2961 × 738 | Grip tape top, floating |
| `Free_Skateboard_Mockup_5.psd` + `.jpg` | 2250 × 3000 | `Design` | 2961 × 738 | Deck bottom, upright |
| `Free_Skateboard_Mockup_6.psd` + `.jpg` | 2250 × 3000 | `Design` | 2961 × 738 | Grip tape, upright |
| `Free_Skateboard_Mockup_7.psd` + `.jpg` | 3000 × 3000 | two `Design` | 2961 × 738 | Top and bottom side by side |

| Field | Value |
|---|---|
| Smart Object | Yes, no warp (placement through the transform only) |
| Blank product | Yes |
| Automated placement possible | Yes |
| Use in Typetees | **None as a product mockup.** Skateboard Deck is not an approved category. It must not be listed, tagged or used as a Skateboard Stickers mockup. A possible later use is as a backdrop for "sticker on a board" scenes, which would need a separate sticker layer drawn on top. |

### 3.5 Hawaiian Shirt: no approved asset

The folder `hawaiian-shirt/mockupnest-free-short-sleeve-shirt/` is empty. The MockupNest "Free Short Sleeve Shirt" was not downloaded (its download link is generated by JavaScript). It is a generic short-sleeve button-up with a chest pocket and a point collar, front view only. It is **not** an approved Hawaiian Shirt mockup: at most it can serve as an engine test for garment mesh warps. The Hawaiian pilot views still need a matching source (see `FREE_MOCKUP_ASSET_RESEARCH.md` §4.2).

### 3.6 Phone Case and AirPods Case

No assets. No free source with clear rights and no account was found.

## 4. Readiness by category

| Category | Usable views now | Automated placement | Blocking gaps |
|---|---|---|---|
| Ceramic Mug | 4 (×2 sides by mirroring) | Proven | Handle mask for two-tone variants; handle-side convention to confirm on the first PrintDoors proof |
| Insulated Tumbler | 4 | Feasible (mesh warp) | Check shape against PD 6796; recolour metal |
| Skateboard Stickers | 5 (square only) | Feasible | Die-cut outlines need non-PSD flat-lay renders |
| Hawaiian Shirt | 0 | n/a | No approved asset |
| Phone Case | 0 | n/a | No asset |
| AirPods Case | 0 | n/a | No asset |
| Skateboard Deck | 7 | Feasible | Not an approved category; reference only |

## 5. Storage rules applied

- `brand/mockup-assets/.gitignore` keeps everything out of git except `README.md`, `.gitignore` and each `LICENSE-SOURCE.md`. ZIPs, PSDs, derived template packages and renders stay local.
- Derived template packages for the mug pilot are in `ceramic-mug/mockups-design-glossy-white-ceramic-mug/template-package/` (ignored).
- Pilot renders are in `brand/mockup-assets/_renders/ceramic-mug-pilot/` (ignored). Contact sheets of the rendered output (flattened, allowed by the license) are committed under `docs/typetees-studio/pilot-mug/`.
