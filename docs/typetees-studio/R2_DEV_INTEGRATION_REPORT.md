# Typetees Studio: development R2 integration check

Branch `feat/studio-mockup-engine`. This follows the Milestone 4 mockup job (`c8f3ba7`) and the dev R2 tooling (`a98b795`). Run on 13 December 2026. Nothing was pushed, merged or deployed.

## Summary

- The ceramic mug mockup job now writes to the **development bucket `typetees-development-files`**.
  - **48 mockups** (2048 × 2048 JPEG) were uploaded.
  - Each was downloaded again: **48/48 sha256 match** the hash of the rendered bytes taken before upload.
  - All 48 also match the earlier run that used local storage, and the reference render matches the CLI path byte for byte.
- **Five things were verified before any write:**
  - bucket name;
  - Cloudflare account;
  - endpoint;
  - prefix;
  - that the keys are dev-only and differ from production.

  A read-only probe of the bucket then returned HTTP 200.
- **Production was never touched.** No production key was used. The production Access Key ID was read only to confirm it differs from the dev one. Nothing was deleted.
- **Upload latency to R2:** 383 ms on average, 315 ms median, 221–1170 ms range, for files of 185–316 KB.
- **Job time:** 6.3–9.7 s for 6 mockups, compared with about 3 s on local disk. Most of the extra time is downloading the template assets from R2 at the start of each job.
- **Retry, idempotency and separation behave the same as on local storage:**
  - an interrupted upload was retried, and only that one mockup was rendered again;
  - a repeated request reused all 24 mockups with no jobs;
  - no production artifacts were created.
- **Tests:** `npm run check` passes with 24 files and 203 tests.

## 1. How the credentials are set up

| Item | Where | Notes |
|---|---|---|
| Access Key ID and Secret Access Key | macOS Keychain, service `typetees-r2-development` | Ryan stored them with `scripts/r2-keychain-setup.sh --dev`: pasted into a hidden dialog, never echoed or written to a file. The script refuses the production key and any bucket other than `typetees-development-files`. |
| Non-secret settings | `apps/typetees-customizer/.env.r2-dev` (mode 600, git-ignored by `.env.*`) | `R2_ACCOUNT_ID`, `S3_BUCKET=typetees-development-files`, `S3_REGION=auto`, `S3_PREFIX=typetees-dev/`, `STUDIO_MOCKUP_DEV_BUCKET=typetees-development-files` |
| App environment | unchanged | `.env`, `.env.r2` and the Railway variables were not modified. `shopify app dev` still uses local disk. |

The keys exist only in the memory of the pilot process. They were never printed, logged, passed on a command line or committed. Only their length and format were checked.

## 2. Bucket verification (before any write)

`verifyDevR2()` in `scripts/studio/mockup-job-pilot.ts` runs these checks in order and stops the run at the first failure. All passed:

| Check | Result |
|---|---|
| Settings file holds only non-secret keys | pass (`R2_ACCOUNT_ID, S3_BUCKET, S3_REGION, S3_PREFIX, STUDIO_MOCKUP_DEV_BUCKET`) |
| Bucket is the approved development bucket | pass (`typetees-development-files`) |
| Bucket name does not look like production | pass |
| `STUDIO_MOCKUP_DEV_BUCKET` names the same bucket | pass |
| Account ID format | pass (`38e799…`) |
| Endpoint is that account's Cloudflare R2 endpoint, no `S3_ENDPOINT` override | pass (`38e799….r2.cloudflarestorage.com`) |
| Prefix is a dev prefix | pass (`typetees-dev/`) |
| Development keys present in Keychain | pass |
| Key formats (32 / 64 hex) | pass |
| Development key is not the production key | pass |
| Read-only probe: `HeadBucket` on `typetees-development-files` with the dev keys | pass (HTTP 200) |

After that, the job's own guard `mockupWriteTarget()` resolved the target to `{ backend: "s3", bucket: "typetees-development-files", prefix: "typetees-dev/" }`. The pilot additionally refuses to continue if it is anything else.

Earlier, a run without `.env.r2-dev` stopped at the first check ("No .env.r2-dev …"), before any request was sent.

**Anonymous access:** an unsigned GET for an uploaded object got HTTP 400, so the object was not served. The bucket stays private. Its settings were not changed.

## 3. Upload and download results

Everything that was written to the dev bucket, under `typetees-dev/typetees-studio-pilot.myshopify.com/`:

| Kind | Objects | Content |
|---|---|---|
| `studio_artwork` | 1 | The approved mug master `wrap.png`, read by the job as the artwork source |
| `studio_mockup_asset` | 28 | The 4 licensed mug template views (7 files each); the job reads its sources through storage |
| `studio_mockup_render` | 48 | The generated mockups |

The pilot made no deletes (storage delete counter = 0). The interrupted upload is simulated before the PUT is sent, so it left no partial object.

**Checksums.** Each mockup's sha256 is computed from the rendered bytes before upload and stored on its file record. After the run, each object was downloaded from R2 again and hashed.

| Comparison | Result |
|---|---|
| Downloaded object = sha256 recorded before upload | **48 / 48** |
| Downloaded object = same mockup from the local-storage pilot (Milestone 4) | **48 / 48** |
| Downloaded `mug-view-1-left-panel-white.jpg` = direct render of that view from the template folder (CLI path) | identical, `d4bf75d2993e2cd56183e6bb74289f6659a1a6834259ef35fc62524d7b8c6adb` |
| Approved master and template packages before and after the run | unchanged |

The full list is in the appendix.

## 4. Timing

The run used an Apple M5 with 16 GB, Node 26.14, a home network connection to Cloudflare R2, and an in-memory database started by the script.

**R2 operations:**

| Operation | Count | Average | Median | Min | Max |
|---|---|---|---|---|---|
| Mockup upload (PUT, 185–316 KB) | 48 | **383 ms** | 315 ms | 221 ms | 1170 ms |
| Source download inside jobs (GET template asset or master) | 72 | 288 ms | 146 ms | 64 ms | 1207 ms |
| Verification download of each mockup (GET) | 48 | 154 ms | 148 ms | 127 ms | 272 ms |
| Initial upload of the 29 sources (259 MB of template packages and the master) | 29 | — | — | — | 46.2 s in total |

**Jobs:**

| Run | Jobs | Job time (6 mockups) | View load per job | Average render | Total, request to last job done | Peak RSS |
|---|---|---|---|---|---|---|
| Plain | 4 + 1 retry | 6.7–9.7 s | 2.7–4.0 s | 392 ms¹ | 35.4 s | 671 MB |
| Personalized | 4 | 6.4–8.8 s | 2.4–3.7 s | 391 ms | 29.6 s | 847 MB |
| Repeat request | 0 | — | — | — | 23 ms (24 reused) | — |

¹ Over the 19 mockups with a timing; the job whose first attempt failed reports no per-mockup timings for that attempt.

How this compares with the local-storage run:

- **Render time is unchanged:** about 390 ms here against 380 ms locally. The engine and quality are unchanged.
- **Job time is about 2.5× longer:**
  - each job first downloads its view's 7 assets, including the large `uv.bin`, plus the master;
  - each of its 6 mockups then waits for one upload of about 0.4 s.
- **Peak memory** is about 170 MB higher than locally, from SDK buffers for the downloads. It is still under the 1 GB worker recommendation.

## 5. Retry, idempotency and separation on R2

| Check | Result |
|---|---|
| Interrupted upload (3rd upload of the plain run failed on purpose) | That job failed attempt 1 with "1 of 6 mockups failed: simulated interrupted upload". Its other 5 mockups were stored. Attempt 2 rendered and uploaded only the missing one (2.8 s). All 8 jobs ended `done`, one with 2 attempts. |
| Idempotency | Repeating the plain request: reused 24, created 0, jobs 0. 48 distinct inputs gave 48 distinct objects. |
| Separation from production artifacts | File kinds after the run: `studio_mockup_render` 48, `studio_mockup_asset` 28, `studio_artwork` 1. Production print kinds (`print_png`, `print_pdf`, `mockup`): **0**. Mockups linked to a design: 0. Every mockup key is under `…/studio_mockup_render/`. |
| Unit tests for these paths (local storage) | Unchanged from Milestone 4: 11 tests in `studio-mockups.test.ts`, covering retry, interrupted upload, duplicates, concurrent jobs, invalid checksums, version changes and separation |

## 6. Tests

```
npm run check   →  exit 0
  Test Files  24 passed (24)
       Tests  203 passed (203)
  theme check: 70 files, no offenses; extension check: 4 files, no offenses; build OK
```

## 7. Changes

| Commit | Change |
|---|---|
| `a98b795` | `scripts/r2-keychain-setup.sh --dev` (dev keys in their own Keychain service, refuses the production key and any other bucket). `scripts/studio/mockup-job-pilot.ts --r2-dev` (the verification above, timing of every storage call, download-and-compare, separation and anonymous checks). |
| this commit | This report only |

The app itself was not changed for this check: the Milestone 4 job and its write guard were used as they are.

## 8. Notes and open points

1. **The objects stay in the dev bucket:** 77 objects, about 270 MB, under `typetees-dev/typetees-studio-pilot.myshopify.com/`. I didn't delete them, as instructed. Ryan can remove that prefix in the Cloudflare dashboard whenever he likes, or keep it for the next milestone.
2. **Licensed template files are now in the dev bucket**, because the job reads its sources through storage. The bucket is private (anonymous GET refused). Keep it that way, since the licence does not allow redistribution.
3. **Per-job source downloads dominate job time on R2.** If mockup volume grows, cache the view assets on the worker by sha256, which is safe because they are checksum-verified. This is an optimisation for a later milestone and was not done here.
4. **Production mockup storage is still undecided.** The guard refuses `typetees-production-files` on purpose.

## Appendix: per-mockup checksums

All objects are 2048 × 2048 JPEG. "Uploaded sha" is the hash recorded before upload; "Downloaded sha" is the hash of the object downloaded from R2.

| Mockup | Bytes | Uploaded sha256 (prefix) | Downloaded sha256 (prefix) | Match |
|---|---|---|---|---|
| mug-view-1-left-panel-white | 243939 | d4bf75d2993e2cd5 | d4bf75d2993e2cd5 | yes |
| mug-view-1-left-panel-black | 257230 | 4a44a7f43ccfaf6c | 4a44a7f43ccfaf6c | yes |
| mug-view-1-left-panel-navy | 260923 | 96c5e84fc3119296 | 96c5e84fc3119296 | yes |
| mug-view-1-right-panel-white | 259427 | bb67e1dba0507bad | bb67e1dba0507bad | yes |
| mug-view-1-right-panel-black | 272142 | 859c179017e9d1f1 | 859c179017e9d1f1 | yes |
| mug-view-1-right-panel-navy | 275948 | ab322b45e57d3203 | ab322b45e57d3203 | yes |
| mug-view-2-left-panel-white | 220963 | e45386bfab48d784 | e45386bfab48d784 | yes |
| mug-view-2-left-panel-black | 245342 | 4104b8507708f5d0 | 4104b8507708f5d0 | yes |
| mug-view-2-left-panel-navy | 250807 | d70dedd8a4918889 | d70dedd8a4918889 | yes |
| mug-view-2-right-panel-white | 248419 | 25411af21a5f13c3 | 25411af21a5f13c3 | yes |
| mug-view-2-right-panel-black | 272256 | 39eb5c7a9c811c94 | 39eb5c7a9c811c94 | yes |
| mug-view-2-right-panel-navy | 277852 | 3e6d04faf5f3279d | 3e6d04faf5f3279d | yes |
| mug-view-3-left-panel-white | 185437 | 71fe35b51ed28f01 | 71fe35b51ed28f01 | yes |
| mug-view-3-left-panel-black | 195559 | a17826e058db762d | a17826e058db762d | yes |
| mug-view-3-left-panel-navy | 198608 | 35a02133f1ae91bf | 35a02133f1ae91bf | yes |
| mug-view-3-right-panel-white | 196807 | f60b526138334b0a | f60b526138334b0a | yes |
| mug-view-3-right-panel-black | 206778 | d7c77930b89db7cb | d7c77930b89db7cb | yes |
| mug-view-3-right-panel-navy | 209895 | 418d7579463c3396 | 418d7579463c3396 | yes |
| mug-view-4-left-panel-white | 202978 | d117d05ef67dd49a | d117d05ef67dd49a | yes |
| mug-view-4-left-panel-black | 216548 | ce6994f9bd47f999 | ce6994f9bd47f999 | yes |
| mug-view-4-left-panel-navy | 220667 | 71706260b48ef48d | 71706260b48ef48d | yes |
| mug-view-4-right-panel-white | 222632 | 1c3890566c13fe58 | 1c3890566c13fe58 | yes |
| mug-view-4-right-panel-black | 235159 | 76ef400de3bcdca1 | 76ef400de3bcdca1 | yes |
| mug-view-4-right-panel-navy | 239363 | cf5b33bac5bfdc6c | cf5b33bac5bfdc6c | yes |
| mug-view-1-left-panel-white-sample | 243689 | 060b7e81378543fe | 060b7e81378543fe | yes |
| mug-view-1-left-panel-black-sample | 256939 | 47716de813a42a5a | 47716de813a42a5a | yes |
| mug-view-1-left-panel-navy-sample | 260591 | 562dfafd66146da0 | 562dfafd66146da0 | yes |
| mug-view-1-right-panel-white-sample | 280527 | 96f28dbabdc2def5 | 96f28dbabdc2def5 | yes |
| mug-view-1-right-panel-black-sample | 293145 | b276a7f9eafb3615 | b276a7f9eafb3615 | yes |
| mug-view-1-right-panel-navy-sample | 297156 | 4b565f341e821e3d | 4b565f341e821e3d | yes |
| mug-view-2-left-panel-white-sample | 220110 | fafcda9a7c7aeab8 | fafcda9a7c7aeab8 | yes |
| mug-view-2-left-panel-black-sample | 244537 | 381b645a6f05512c | 381b645a6f05512c | yes |
| mug-view-2-left-panel-navy-sample | 250019 | cfa15450124ccb7a | cfa15450124ccb7a | yes |
| mug-view-2-right-panel-white-sample | 286755 | e493f875932a3118 | e493f875932a3118 | yes |
| mug-view-2-right-panel-black-sample | 310808 | e01228334cbdd4dd | e01228334cbdd4dd | yes |
| mug-view-2-right-panel-navy-sample | 316344 | dfa80db211aa8296 | dfa80db211aa8296 | yes |
| mug-view-3-left-panel-white-sample | 185259 | d9ddc26b6b34e666 | d9ddc26b6b34e666 | yes |
| mug-view-3-left-panel-black-sample | 195290 | e18d2bd4f27af37e | e18d2bd4f27af37e | yes |
| mug-view-3-left-panel-navy-sample | 198364 | fde8c8a7ebc35d30 | fde8c8a7ebc35d30 | yes |
| mug-view-3-right-panel-white-sample | 217704 | f62edc91d4ecf311 | f62edc91d4ecf311 | yes |
| mug-view-3-right-panel-black-sample | 228492 | 200f4234c533df90 | 200f4234c533df90 | yes |
| mug-view-3-right-panel-navy-sample | 231711 | 3f1f96bdb9516d07 | 3f1f96bdb9516d07 | yes |
| mug-view-4-left-panel-white-sample | 202576 | cfb71557bfd86b43 | cfb71557bfd86b43 | yes |
| mug-view-4-left-panel-black-sample | 216150 | afc74d23cce8cf81 | afc74d23cce8cf81 | yes |
| mug-view-4-left-panel-navy-sample | 220280 | 744b5cca5ba629e4 | 744b5cca5ba629e4 | yes |
| mug-view-4-right-panel-white-sample | 245701 | cfb284c662bd09a7 | cfb284c662bd09a7 | yes |
| mug-view-4-right-panel-black-sample | 258157 | 9eded97ad7bf8442 | 9eded97ad7bf8442 | yes |
| mug-view-4-right-panel-navy-sample | 262427 | 5bccbc1858329770 | 5bccbc1858329770 | yes |

The full hashes and object keys are in the local, git-ignored `brand/mockup-assets/ceramic-mug/job-pilot-r2/report.json`.
