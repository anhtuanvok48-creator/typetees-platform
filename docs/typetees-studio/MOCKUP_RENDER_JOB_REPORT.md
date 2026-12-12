# Typetees Studio: mockup render job (Milestone 4)

Branch `feat/studio-mockup-engine`. Nothing was pushed, merged or deployed. No schema change or migration was needed. Production database, production R2, Shopify and PrintDoors were not touched.

## Summary

- The mockup engine now runs as a **`render_mockup` job on the existing job queue**. Results go into the existing `GeneratedMockup` table, and files go through the existing storage abstraction. There is no new queue, table, field or migration.
- **Pilot, real ceramic mug:** 4 template views × 2 sides × White/Black/Navy, plain and with sample personalization, gives **48 mockups at 2048 × 2048 JPEG**, all validated.
  - One upload was interrupted on purpose and recovered on retry.
  - A repeated request reused all 24 existing mockups without rendering.
  - The job output for a reference render is **byte-identical** to the existing CLI path. The approved master and template files have the same checksums afterwards.
- **R2 blocker: there is no development R2 bucket.** The only bucket configured on this machine is the production bucket `typetees-production-files` (`.env.r2`, used only by `npm run r2:verify`, keys in the Keychain under `typetees-r2-production`). There is no dev or staging bucket and no dev keys. Following the brief, **nothing was written to R2**. The pilot used isolated local storage, and the job refuses to write to any bucket that isn't explicitly verified as development (see §4). To test R2 for real, Ryan needs to create a development bucket and token; then I set `STUDIO_MOCKUP_DEV_BUCKET` and rerun the pilot.
- **Tests:** 11 new tests; `npm run check` passes with 24 files and 203 tests.

![48 job renders: rows are view 1–4 × left/right side, columns are White, Black, Navy, then the same with sample personalization](pilot-mug/mug-render-job-sheet.jpg)

## 1. Workflow

| Step | Where |
|---|---|
| 1. Request | `requestMockups({ shop, artworkVersionId, mockupTemplateId, variantKeys?, viewKeys?, sample? })` in `app/models/studio-mockups.server.ts` |
| 2–3. Validate sources | Artwork version **approved + locked**. Its product base **active + locked**, and in the pilot categories (`mug` only). Customization profile **active + locked** when present. Mockup template **active + locked** and for the same base version. View configs must match their stored sha256. Every asset the view needs must be attached. A master is required for every print area a view draws. Sample inputs are validated with the customer rules (`buildZoneDesign`) and normalized (`"  maya "` → `"MAYA"`). |
| 4. Create or reuse records | One `GeneratedMockup` per view × side × variant, keyed by a stable **input hash** (§3). If a row with that hash is done, it is reused. If it failed, it is re-queued. If it is queued or rendering, it is left alone. One `render_mockup` job per view is enqueued, only for rows that need work. |
| 5. Load sources | The job loads the view's assets and the approved master through the storage abstraction (`readFileBytes`). Every file's sha256 is checked against its `StoredFile.sha256` first. Sample personalization is drawn on the master with the **production print renderer** (`renderAreaPng`), unchanged, so the mockup shows what would print. |
| 6. Render | The existing `loadView` / `renderMockup` engine, unchanged. Each view is loaded once per job, then every side × variant is rendered from it. |
| 7. Validate output | The decoded format must equal the view's format. Width and height must be exactly the view's output size (2048). The sha256 is computed. |
| 8. Store | `storeStudioFile` with kind `studio_mockup_render`, no design, deduplicated by checksum. The write destination is checked first (§4). |
| 9. Record | The row gets `fileId`, `width`, `height`, `engineVersion` (`mockup-engine/1`), `renderedAt` and status `done`. The output checksum is the file's `sha256`. |
| 10. Complete or fail | The job completes when every row is done. Otherwise failed rows are marked `failed` with their error and the job throws, so the existing queue retries it with backoff (max 3 attempts). |

`app/worker.server.ts` registers the `render_mockup` handler, and `app/models/jobs.server.ts` adds the job type. Nothing else in the worker changed.

## 2. Idempotency and concurrency

- **Stable input hash:** sha256 of canonical JSON of the engine version, artwork version id, view id, view config sha, every asset sha, every master sha, print-area geometry, product base variant id, side, effective colours and normalized sample.
  - A new artwork version, template version, variant (colours) or sample gives a new row.
  - The same inputs always give the same row, because `GeneratedMockup` is unique on `(shop, inputHash)`, and a concurrent create falls back to the existing row.
- **Duplicate requests:** while pending, they return the same rows and the same jobs (job `dedupeKey` = view + row ids). Once done, they return `reused` and enqueue nothing.
- **No overwriting:**
  - Each row is claimed with a conditional update (`queued`/`failed` → `rendering`), and the claim's `updatedAt` is kept as a stamp.
  - The result is only written if the row is still `rendering` with that stamp. A worker that lost its row drops its own new file.
  - Output keys are random per upload, so two workers can never write to the same object.
- **Dead workers:** a row stuck in `rendering` longer than the queue's lock timeout (10 min) can be taken over. A row that is actively rendering is never taken over.
- **Partial failure:** rows already done are skipped on retry, so only the failed ones render again.
- **Interrupted upload:** the file record is only created after the object is stored (`storeFile`), so an interrupted upload leaves no record, and the retry uploads again under a new key.

## 3. Data and storage separation

- **No schema change.** The existing tables cover everything:
  - `GeneratedMockup` holds status, input hash, engine version, file, size, error and timestamps;
  - `StoredFile` holds the output checksum, key and size;
  - `MockupViewAsset` and `ArtworkLayer` point at the source files.
- **Mockups are never production artifacts:**
  - they are kind `studio_mockup_render` with no `designId`;
  - the compile step only accepts `studio_artwork` files as print masters;
  - the print job only reads `studio_artwork` files and design files.

  All three are tested.
- **Read-only inputs:** approved masters and template files are only read, never written. The database holds only references and metadata.

## 4. Storage destination guard

`mockupWriteTarget()` runs before each view is rendered, so a refused destination stops the job before any work or write:

| Storage backend | Result |
|---|---|
| Local disk (dev default when `S3_BUCKET` is unset; tests) | Allowed |
| S3/R2 with a bucket name containing "prod" | **Refused** |
| S3/R2 without `STUDIO_MOCKUP_DEV_BUCKET`, or with a different value | **Refused** ("not verified") |
| S3/R2 with `STUDIO_MOCKUP_DEV_BUCKET` equal to `S3_BUCKET` and not production-looking | Allowed |

Production runs with `S3_BUCKET=typetees-production-files`, so mockup jobs there refuse to write until a decision is made about where production mockups belong. That decision is part of a later milestone.

## 5. Pilot run (real mug assets)

`npm run studio:job-pilot -- --templates <mug template-package> --out <dir>` (`scripts/studio/mockup-job-pilot.ts`):

| Item | Setup |
|---|---|
| Database | A **fresh in-memory PGlite server the script starts itself** (`memory://`, random local port), migrated with `prisma migrate deploy`, and stopped at the end. Not the shared dev database, not production. |
| Storage | Local disk in the git-ignored `brand/mockup-assets/ceramic-mug/job-pilot/storage`. All S3/R2 environment variables are cleared before start. |
| Product base | `mug-11oz-two-tone` v1: PrintDoors 2891, wrap 225.00 × 96.37 mm at 500 DPI, variants White / Black (`#1b1c1f` handle and inside) / Navy (`#1f2b4a`) |
| Artwork | v1, master `docs/product-launch/design/3-mug/production/wrap.png` (4429 × 1897, sha `3cbb4a1d…21819`) |
| Profile | mood + name zones from the launch catalog |
| Mockup template | Mockups Design MD1231 v1, 4 views (the Milestone 1.2 packages) |
| Sample | mood "POWERED BY COFFEE", name "maya" (stored as `MAYA`) |
| Machine | Apple M5, 16 GB, Node 26.14, the job in one process (DB in a separate process) |

### Results

| Metric | Plain run | Personalized run |
|---|---|---|
| Mockups requested | 24 (4 jobs) | 24 (4 jobs) |
| Average render time per image | **382 ms** (338–468) | **379 ms** (337–449) |
| View load per job (assets read and checked + `loadView`) | 296–437 ms | 729–848 ms (includes drawing the sample on the 4429 px master) |
| Upload time per image (local disk) | 1.1 ms average, 2 ms max | 1.2 ms average, 4 ms max |
| Job time (6 images) | 2.5–3.1 s | 2.9–3.4 s |
| Total time for the run, request to last job done | 11.7 s (includes 1 retry) | 12.3 s |
| Peak RSS during the run | **547 MB** | **676 MB** |

- **Images:** 48 generated, 48 distinct files. Every one is 2048 × 2048 JPEG at quality 90, 185–316 KB. The per-image list with checksums is in the appendix.
- **Repeat request** (plain): reused 24, created 0, enqueued 0 jobs, in 10 ms.
- **Retry behaviour:** the 3rd upload of the plain run was interrupted on purpose.
  - That job (6 images) failed with "1 of 6 mockups failed: simulated interrupted upload" after storing the 5 others.
  - Attempt 2 rendered only the failed image (644 ms) and completed.
  - All 8 jobs ended `done`: one needed 2 attempts, the rest 1.
- **Memory:**
  - The job process starts at 230 MB (Prisma client and app modules) before rendering.
  - The plain peak (547 MB) is close to the Milestone 1.1 batch benchmark (513 MB, engine only). The engine is unchanged, and the gap is the job process's own overhead.
  - Personalized runs peak higher (676 MB) because the production renderer draws the sample onto the full 500 DPI master.
  - The process maximum (753 MB) includes the parity check renders at the end of the script.
  - **I recommend at least 1 GB for the worker that runs mockup jobs**, unchanged from Milestone 1.1. The worker queue runs one job at a time.
- **R2 upload time: not measured** (blocker above). PutObject of about 250 KB should be dominated by network latency. I'll measure it once a dev bucket exists.

### Quality parity

- The view 1 / left panel / White mockup from the job has sha256 `d4bf75d2…` and is **byte-identical** to rendering the same view directly from the package folder, which is the existing CLI path.
- The production template stores the height rounded to 2 decimals (96.37 mm). Rendering with the exact value (96.3715 mm) gives the same bytes too.
- The 2048 px size and JPEG quality 90 are unchanged.

### Inputs unchanged

The master and all 4 view packages (every file) have the same sha256 before and after the run.

## 6. Tests

`app/models/studio-mockups.test.ts`, 11 tests, uses a small synthetic mug template (64 × 48 canvas, 256 px output) so it runs in seconds:

| Requirement | Test |
|---|---|
| White, Black, Navy + multiple views + successful completion | 2 views × 2 sides × 3 variants: 12 rows done, 2 jobs done, valid 256 px JPEG files with matching checksums, handle colour differs per variant |
| Personalized mockups | Normalized sample, separate rows and different output from plain; same sample spelled differently reuses rows; invalid sample rejected |
| Duplicate requests | Same rows and jobs while pending; reuse and no job once done; rows unchanged |
| Changed artwork / template / variant | New artwork version, new template version and other variant each get new rows (16 distinct hashes); old rows untouched; new artwork visible in the new render |
| Invalid sources | Unapproved artwork, draft template, other shop, unknown variant, non-mug base: all refused, no rows created |
| Retry after failure + interrupted upload | 2nd upload fails: job retried, 5 rows kept, no orphan file record, attempt 2 renders the 1 failed row only |
| Invalid source asset checksum | Tampered background → every row failed, no render stored; tampered master → "Artwork master wrap checksum mismatch" |
| Concurrent job requests | Two workers on the same rows at once: each row rendered exactly once, every stored file referenced |
| Dead worker | Stale `rendering` row taken over; live one left alone |
| Mockup / production separation | A mockup can't be compiled as a print master or loaded as print artwork; mockups never have a design; approved master byte-identical |
| Storage guard | Production-looking, unverified and mismatched buckets refused; job stops before rendering or writing |

The real-asset pilot (§5) covers the same flow at full size.

## 7. Files

| File | Change |
|---|---|
| `app/models/studio-mockups.server.ts` (new) | Request, job, input hash, claims, destination guard |
| `app/studio/mockup/personalize.server.ts` (new) | Sample personalization through the production print renderer (called, not modified) |
| `app/models/jobs.server.ts`, `app/worker.server.ts` | `render_mockup` job type and handler |
| `app/models/studio-mockups.test.ts` (new) | 11 tests |
| `scripts/studio/mockup-job-pilot.ts` (new), `package.json` | `npm run studio:job-pilot` |
| `docs/typetees-studio/pilot-mug/mug-render-job-sheet.jpg` (new) | Contact sheet of the 48 renders (256 px thumbnails) |

The mockup engine, the print renderer, the approved master and the template packages were not modified. Renders and the pilot storage stay in git-ignored `brand/mockup-assets/ceramic-mug/job-pilot/`.

## 8. Notes and remaining risks

1. **No dev R2 bucket** (blocker for a real R2 test). Next step needs Ryan: create a dev bucket and token (I won't create accounts or keys). After that: set `STUDIO_MOCKUP_DEV_BUCKET`, rerun the pilot and add R2 timings.
2. **Production mockup storage is undecided.** The guard blocks the production bucket on purpose. When mockups go live, decide on a prefix or bucket for presentation images and relax the guard explicitly.
3. **Personalized left panels differ slightly from plain ones** (sizes in the appendix), because the whole master is re-rendered through the print renderer. This is expected, since the mockup shows exactly what would print.
4. **Mockup jobs share the worker with print jobs.** A burst of mockup requests delays print jobs by about 3 s per view. If Studio grows, run mockups on a separate worker instance (`WORKER_ENABLED=false` on web) or give print jobs priority. That is not needed for the pilot.
5. **Failed rows stay `failed` after the last attempt** until the same request is made again, which re-queues them. There is no automatic cleanup of failed rows yet.

## Appendix: pilot outputs

All 48 are 2048 × 2048 JPEG.

| File | Size | Bytes | sha256 |
|---|---|---|---|
| mug-view-1-left-panel-white.jpg | 2048 × 2048 | 243939 | `d4bf75d2993e2cd5…` |
| mug-view-1-left-panel-navy.jpg | 2048 × 2048 | 260923 | `96c5e84fc3119296…` |
| mug-view-1-left-panel-black.jpg | 2048 × 2048 | 257230 | `4a44a7f43ccfaf6c…` |
| mug-view-1-right-panel-white.jpg | 2048 × 2048 | 259427 | `bb67e1dba0507bad…` |
| mug-view-1-right-panel-black.jpg | 2048 × 2048 | 272142 | `859c179017e9d1f1…` |
| mug-view-1-right-panel-navy.jpg | 2048 × 2048 | 275948 | `ab322b45e57d3203…` |
| mug-view-2-left-panel-white.jpg | 2048 × 2048 | 220963 | `e45386bfab48d784…` |
| mug-view-2-left-panel-black.jpg | 2048 × 2048 | 245342 | `4104b8507708f5d0…` |
| mug-view-2-left-panel-navy.jpg | 2048 × 2048 | 250807 | `d70dedd8a4918889…` |
| mug-view-2-right-panel-black.jpg | 2048 × 2048 | 272256 | `39eb5c7a9c811c94…` |
| mug-view-2-right-panel-white.jpg | 2048 × 2048 | 248419 | `25411af21a5f13c3…` |
| mug-view-2-right-panel-navy.jpg | 2048 × 2048 | 277852 | `3e6d04faf5f3279d…` |
| mug-view-3-left-panel-white.jpg | 2048 × 2048 | 185437 | `71fe35b51ed28f01…` |
| mug-view-3-left-panel-black.jpg | 2048 × 2048 | 195559 | `a17826e058db762d…` |
| mug-view-3-right-panel-white.jpg | 2048 × 2048 | 196807 | `f60b526138334b0a…` |
| mug-view-3-left-panel-navy.jpg | 2048 × 2048 | 198608 | `35a02133f1ae91bf…` |
| mug-view-3-right-panel-black.jpg | 2048 × 2048 | 206778 | `d7c77930b89db7cb…` |
| mug-view-3-right-panel-navy.jpg | 2048 × 2048 | 209895 | `418d7579463c3396…` |
| mug-view-4-left-panel-white.jpg | 2048 × 2048 | 202978 | `d117d05ef67dd49a…` |
| mug-view-4-left-panel-black.jpg | 2048 × 2048 | 216548 | `ce6994f9bd47f999…` |
| mug-view-4-left-panel-navy.jpg | 2048 × 2048 | 220667 | `71706260b48ef48d…` |
| mug-view-4-right-panel-white.jpg | 2048 × 2048 | 222632 | `1c3890566c13fe58…` |
| mug-view-4-right-panel-black.jpg | 2048 × 2048 | 235159 | `76ef400de3bcdca1…` |
| mug-view-4-right-panel-navy.jpg | 2048 × 2048 | 239363 | `cf5b33bac5bfdc6c…` |
| mug-view-1-left-panel-black-sample.jpg | 2048 × 2048 | 256939 | `47716de813a42a5a…` |
| mug-view-1-left-panel-white-sample.jpg | 2048 × 2048 | 243689 | `060b7e81378543fe…` |
| mug-view-1-left-panel-navy-sample.jpg | 2048 × 2048 | 260591 | `562dfafd66146da0…` |
| mug-view-1-right-panel-white-sample.jpg | 2048 × 2048 | 280527 | `96f28dbabdc2def5…` |
| mug-view-1-right-panel-black-sample.jpg | 2048 × 2048 | 293145 | `b276a7f9eafb3615…` |
| mug-view-1-right-panel-navy-sample.jpg | 2048 × 2048 | 297156 | `4b565f341e821e3d…` |
| mug-view-2-left-panel-black-sample.jpg | 2048 × 2048 | 244537 | `381b645a6f05512c…` |
| mug-view-2-left-panel-white-sample.jpg | 2048 × 2048 | 220110 | `fafcda9a7c7aeab8…` |
| mug-view-2-left-panel-navy-sample.jpg | 2048 × 2048 | 250019 | `cfa15450124ccb7a…` |
| mug-view-2-right-panel-white-sample.jpg | 2048 × 2048 | 286755 | `e493f875932a3118…` |
| mug-view-2-right-panel-black-sample.jpg | 2048 × 2048 | 310808 | `e01228334cbdd4dd…` |
| mug-view-2-right-panel-navy-sample.jpg | 2048 × 2048 | 316344 | `dfa80db211aa8296…` |
| mug-view-3-left-panel-white-sample.jpg | 2048 × 2048 | 185259 | `d9ddc26b6b34e666…` |
| mug-view-3-left-panel-black-sample.jpg | 2048 × 2048 | 195290 | `e18d2bd4f27af37e…` |
| mug-view-3-left-panel-navy-sample.jpg | 2048 × 2048 | 198364 | `fde8c8a7ebc35d30…` |
| mug-view-3-right-panel-white-sample.jpg | 2048 × 2048 | 217704 | `f62edc91d4ecf311…` |
| mug-view-3-right-panel-navy-sample.jpg | 2048 × 2048 | 231711 | `3f1f96bdb9516d07…` |
| mug-view-3-right-panel-black-sample.jpg | 2048 × 2048 | 228492 | `200f4234c533df90…` |
| mug-view-4-left-panel-black-sample.jpg | 2048 × 2048 | 216150 | `afc74d23cce8cf81…` |
| mug-view-4-left-panel-white-sample.jpg | 2048 × 2048 | 202576 | `cfb71557bfd86b43…` |
| mug-view-4-left-panel-navy-sample.jpg | 2048 × 2048 | 220280 | `744b5cca5ba629e4…` |
| mug-view-4-right-panel-white-sample.jpg | 2048 × 2048 | 245701 | `cfb284c662bd09a7…` |
| mug-view-4-right-panel-navy-sample.jpg | 2048 × 2048 | 262427 | `5bccbc1858329770…` |
| mug-view-4-right-panel-black-sample.jpg | 2048 × 2048 | 258157 | `9eded97ad7bf8442…` |

Full checksums are in the local `brand/mockup-assets/ceramic-mug/job-pilot/report.json`.
