# Milestone 5 (proposed): minimal Studio Admin for the ceramic mug

Status: PROPOSAL. This is waiting for Ryan to choose the next milestone, and no code has been written for it.

Branch `feat/studio-mockup-engine`. This runs on the dev store `typetees-development` only, with the same boundaries as Milestones 2–4:

- no push or merge;
- no deploy;
- no production DB or production R2;
- nothing published to Shopify;
- no PrintDoors;
- ceramic mug only.

## Why this next

Everything built so far, from the schema to the template compile and the mockup job, can only be driven by scripts. The dev database has no Studio data. This milestone lets Ryan see and operate the mug pipeline in the embedded admin. It doesn't add new rendering or new categories.

## Scope

| # | Feature | Notes |
|---|---|---|
| 1 | **Studio section in admin nav**, behind `STUDIO_ENABLED` | Off by default. Set only in the dev `.env`. |
| 2 | **Import the mug** (one button, dev only) | Creates the mug Product Base (White/Black/Navy), the production template, a customization profile from the launch catalog, the approved artwork `wrap.png` and Mockup Template v1 from the local template package. It does exactly what the pilot script does today, through the same model functions. Running it again does nothing. |
| 3 | **Studio overview**: Product Bases, Artworks, Mockup Templates | Read-only lists with status (draft / approved / locked) and version |
| 4 | **Artwork detail** | Master preview, checksum, version, lock state; **Approve & lock** and **Apply to template** using the existing Milestone 3 functions |
| 5 | **Render mockups** | A form to pick variants and views, with an optional sample name or mood. Calls `requestMockups` and shows how many were created, reused or queued. |
| 6 | **Mockup gallery** | A grid of `GeneratedMockup` rows grouped by view and colour, showing status (queued / rendering / done / failed), errors and a **Retry failed** button. Images are served through the existing signed `/files/:id` route. |
| 7 | **Queue page** | Add the label "Mockups" for `render_mockup` jobs. No other change. |

Out of scope:

- template calibration or warp editor;
- zone editor;
- artwork upload from the browser (the import covers the pilot);
- Shopify listings;
- other categories;
- production mockup storage.

## Storage during this milestone

The app's dev `.env` stays on local disk. If R2 should be used from the admin, the dev app would read `.env.r2-dev` and its Keychain keys, which needs a small loader change. That change is only made with Ryan's approval. The write guard from Milestone 4 stays in force either way.

## Tests

- Loader and action tests for each new route on PGlite: authentication, shop isolation, the flag being off, and invalid ids.
- Import idempotency.
- Approve, lock and apply errors.
- Render request validation.
- A gallery state for each status.
- Retry of failed rows.
- `npm run check` must pass.
- A browser check on the dev store with screenshots.

## Rough size

About 3–4 days: 5 routes, 1 import service, and tests. No schema change is expected; if one turns out to be needed, I stop and explain it first.
