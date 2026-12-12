# Typetees Studio: compile and print from approved artwork (Milestone 3)

Branch `feat/studio-mockup-engine`. There is no migration in this milestone, no database outside the in-memory test databases was used, and nothing was pushed or deployed. Shopify, R2 and production were not touched.

## What it does

An approved Studio artwork version can now drive a live customizer template. Orders on that template print from the approved file in private storage, after a checksum check, instead of downloading an image from the Shopify CDN.

1. **`applyArtworkVersionToTemplate({ shop, templateId, artworkVersionId, variantMap? })`** (`app/models/studio.server.ts`):
   - It only accepts a **locked, approved** artwork version whose product base is **active and locked** and whose customization profile (if any) is **active and locked**. Draft content can never reach a live product.
   - It validates the variant map. Keys must be Shopify variant GIDs, and values must be enabled variants of that base version.
   - It compiles the version, then writes `config`, `artworkVersionId` and `studioVariantMap`.
   - On any problem it throws (`StudioStateError` / `StudioCompileError`) and leaves the template untouched.
   - It does not sync the storefront metafield. The admin action that calls it will call the existing `syncTemplateMetafield`.
2. **`compileTemplateConfig`** (`app/studio/compile.ts`, pure). It builds the config as follows:
   - **Areas:** one print area per production template, sized from the verified mm spec (225 × 96.4 mm → 8.8583 × 3.7953 in). The template DPI comes from the production templates, which must all share one value.
   - **Artwork:** each area's single full-bleed **master** layer becomes `artworkFileId` + `artworkSha256`. Original and preview layers are ignored. An area without a layer stays blank.
   - **Zones:** they come from the profile. A zone product disables free text and uploads, which is the customizer's own rule. `requireDesign` comes from the profile.
   - **Kept from the current config:** the storefront settings (mockup photo, print box on the photo, the `artworkUrl` preview image) and the text/image rules when there is no profile.
   - **Refused, with a clear message:** transformed or multiple placed layers (not printable exactly yet), files from another shop or of the wrong kind, layers or zones on areas the base doesn't have, mixed DPIs, and anything `parseTemplateConfig` rejects.
3. **Print job** (`app/services/render-job.server.ts`). When an area has `artworkFileId`, the job reads that file from storage (same shop, kind `studio_artwork`) and checks its sha256 against the value frozen in the template. If they differ, the job fails and retries, and no print file is made. Areas without it work exactly as before with `artworkUrl`.
4. **Schema** (`app/customizer/schema.ts`):
   - `PrintArea` gains the optional `artworkFileId` / `artworkSha256`, which must appear together and be valid.
   - `toStorefrontConfig` strips both, so the theme metafield never carries private file references.
5. **Snapshots.** These need no change: the compiled config (with file id and sha) is part of each design's `TemplateSnapshot`, so orders stay reproducible after a template moves to a newer artwork version.

**Small fix found while testing.** A storefront save with personalization fields but no `areas` key caused a 500 (`uploadIdsOf` called `Object.values(undefined)`). It now handles a missing `areas`. This affects untrusted input only.

## Tests

| File | Cases |
|---|---|
| `app/studio/compile.test.ts` (5) | mm→in, DPI, master→file ref, zones and rules; storefront settings kept and extra areas dropped; no-profile case; blank areas; every refusal listed above |
| `app/models/studio-apply.test.ts` (5) | Apply sets config, link and variant map, and the storefront config has no file ref; lock, state and variant-map checks in order; compile failure leaves the template unchanged; storefront save (zone only) → order → print from storage, with any network call failing the test: print PNG is 1329 × 569 (225 × 96.4 mm at 150 dpi) with the red master artwork; tampered stored bytes → job fails with "checksum mismatch" and no print file |
| `app/customizer/schema.test.ts` (+1) | File reference validation and storefront stripping |

`npm run check` passes: 23 test files, 192 tests, plus typecheck, lint, build, theme check and extension check.

## Not done (next steps, need approval)

- An admin page or button to apply a version and sync the metafield (Studio UI).
- The `render_mockup` job filling `GeneratedMockup` with the mockup engine.
- Printing transformed or multiple layers. Today only full-bleed master files print, which fits the launch mugs (one wrap master per artwork).
- Creating the six launch products as Product Base / Artwork rows (an import script).
