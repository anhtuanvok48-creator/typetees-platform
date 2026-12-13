# Typetees Studio: minimal admin for the ceramic mug (Milestone 5)

Branch `feat/studio-mockup-engine`. Scope as approved in [MILESTONE_5_SCOPE.md](MILESTONE_5_SCOPE.md). Nothing was pushed, merged or deployed. There was no schema change. Nothing was written to Shopify, production or R2.

## What was built

Two admin pages appear when the dev-only flag `STUDIO_ENABLED=true` is set. A "Studio" link then shows in the app nav. With the flag off, the link is hidden and every Studio loader and action returns 404.

| Page | What it does |
|---|---|
| `/app/studio` | Lists the shop's **Artworks** (versions, status, mockup count), **Product bases** and **Mockup templates**. It also has an **Import ceramic mug** button, which is idempotent: a second click changes nothing. |
| `/app/studio/artworks/:id` | Shows the version list, the print master with its size and sha256, and an **Approve and lock** button for drafts. It has a **Render mockups** form (template, colours, views, optional sample mood and name), a **mockup gallery** that refreshes every 3 s while jobs run, and a **Retry failed** button. |
| `/app/queue` | `render_mockup` jobs are now labelled "Mockups". |

![Overview](studio-admin/1-overview.jpg)
![Draft artwork](studio-admin/2-artwork-draft.jpg)
![Render form](studio-admin/3-render-form.jpg)
![Gallery](studio-admin/4-gallery.jpg)

These screenshots come from the real page components with the real mug assets. The data came from the real loaders and actions, and the 24 mockups were rendered by the real job. I rendered the pages to HTML with the app's CSS and fonts and opened them in the browser, not inside the embedded Shopify admin. See "Not yet checked" below.

## How it works

- **The import** reuses one service, `importMugPilot` in `app/models/studio-admin.server.ts`. The pilot script now calls the same function.
  - It creates the mug Product Base v1 (White/Black/Navy, wrap 225 × 96.37 mm at 500 dpi), the mood+name profile and Mockup Template v1, all locked.
  - It creates the artwork version as a **draft**, so approving it is a real step in the admin.
  - Rows that already exist are reused and never modified. Files are deduplicated by checksum.
  - It reads its sources from the repo by default: the git-ignored template package and the mug `wrap.png`. `STUDIO_MUG_TEMPLATES_DIR` and `STUDIO_MUG_MASTER` override them.
- **Approve and lock** (`approveArtworkVersion`) works only on drafts.
  - The product base and profile must already be locked.
  - Every production area must have a master.
  - It uses a conditional update, so two clicks can't race.
- **Render** calls the Milestone 4 `requestMockups` without changes: it validates locked sources, keeps the stable input hash, reuses existing mockups and starts the queue job. The page reports how many mockups were new, reused or queued again.
- **Retry failed** (`retryFailedMockups`) re-requests the failed rows with their own view, colour and sample. The same inputs give the same rows, which are queued again.
- **Images** are served through the existing signed `/files/:id` route, with links valid for 1 hour.

After the refactor, the pilot script reproduced the Milestone 4 output: 48/48 identical checksums, and a repeat request reused 24.

## Not done, on purpose

- **Applying an artwork to a customizer product.** The Milestone 3 function exists, but applying also updates the product's storefront metafield on Shopify. That is a Shopify write, so it should be its own approved step.
- No template calibration editor, zone editor, browser upload of artwork, Shopify listings or other categories (out of scope).

## Tests

`app/routes/__tests__/app.studio.test.ts` has 11 new tests:

- flag off (no nav link, 404 on every route);
- import source paths;
- import creates locked rows and a draft artwork, and runs once;
- missing source files;
- shop isolation in the overview;
- a draft can't be rendered, then approve and lock, approved only once;
- render a chosen subset in the background, then the gallery shows done images with signed links, and a repeat request reuses them;
- sample personalization, valid and invalid;
- form validation and refusal of other artworks or shops;
- Retry failed;
- the queue label.

```
npm run check  →  exit 0, 25 test files, 214 tests passed; theme/extension checks clean; build OK
```

## Not yet checked: the embedded admin on the dev store

`shopify app dev` wasn't running, and I didn't start it myself: it opens a tunnel and updates the dev app's URLs. `STUDIO_ENABLED=true` is now in the dev `.env` (git-ignored).

To check it in the embedded admin:

1. Run `shopify app dev` as usual.
2. Open **Studio** in the app nav.
3. Click **Import ceramic mug**, approve v1, then render.

The import writes Studio rows to the shared dev database and about 260 MB of template files to the dev app's local file storage. It doesn't touch orders or existing files.

## Files

| File | Change |
|---|---|
| `app/models/studio-admin.server.ts` (new) | Flag, mug import, approve, retry, page queries |
| `app/routes/app.studio._index.tsx`, `app/routes/app.studio.artworks.$id.tsx` (new) | The two pages |
| `app/routes/app.tsx`, `app/routes/app.queue.tsx` | Nav link behind the flag; "Mockups" job label |
| `app/components/brand.tsx`, `app/styles/typetees-admin.css` | `StudioBadge`, gallery and form styles |
| `app/routes/__tests__/app.studio.test.ts` (new) | 11 tests |
| `scripts/studio/mockup-job-pilot.ts` | Uses the shared import |
| `.env.example` | Documents `STUDIO_ENABLED` and the import overrides |
