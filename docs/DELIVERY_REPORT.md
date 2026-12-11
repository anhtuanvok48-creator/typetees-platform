# Typetees platform – Delivery report

> Launch readiness, open risks and the path to production are tracked in [PRODUCTION_READINESS_AUDIT.md](PRODUCTION_READINESS_AUDIT.md).

Date: 2026-12-11. Branch: `feat/platform` (stacked on `feat/phase-1-foundation` and `chore/readiness-check`). Nothing has been deployed, published or pushed.

## 1. What was built

### Customizer app (`apps/typetees-customizer`)

**Merchant side (embedded admin)**
- **Products page.** Pick any product to make it customizable. New templates start with sensible defaults and the product photo as the front mockup.
- **Template editor.** Edit print areas (label, mockup image, print box on the mockup, physical size in inches), text rules (fonts from the bundled catalog, color palette, custom colors on or off, size range, max length and lines, layers per area), image rules (on or off, max file size, minimum DPI, layers per area), print DPI, and whether a design is required to add to cart.
- **Designs page.** Designs filtered by To print, Printed, Cancelled and Not ordered. Detail view with mockups, layer list, short-lived signed download links for print PNG and PDF files and uploads, Regenerate, and Mark printed.
- **Dashboard.** Counts and setup steps.

**Customer side (theme app extension "Typetees customizer")**
- Live preview on the product photo for each print area (for example Front and Back).
- Text layers with font, color, size, alignment and rotation controls. Image uploads with a DPI quality check against the physical print size.
- Drag to move with center snap, arrow keys to nudge, Delete to remove, and layer ordering.
- Admin limits are enforced both in the browser and again on the server.
- A preview dialog shows realistic mockups.
- Designs save automatically before Add to cart. The cart line gets a readable `Design` summary plus a hidden `_design_id`.
- Designs resume from the device. Signed-in customers can reopen saved designs, and duplicating an ordered design starts a new editable copy.
- Clear error messages for an unreachable proxy, timeouts, invalid files, server validation errors and designs already ordered.

**Backend**
- **Data model** (Prisma): `CustomizerTemplate`, `Design`, `StoredFile`, `Job`, plus Shopify `Session`.
- **App proxy** (`/apps/typetees/*`) with Shopify signature verification. It trusts only the signed `logged_in_customer_id`, rate-limits per shop and IP, and caps body sizes.
- **Uploads.** Re-encoded with sharp: EXIF stripped, only PNG, JPEG and WebP accepted (SVG and animated images rejected), 12,000 px limit.
- **Rendering.** One SVG renderer drives the browser preview, the mockups and the print files. Print PNGs at template DPI carry pHYs metadata. PDFs are at physical size. Bundled OFL fonts keep text identical in preview and print.
- **Background jobs.** Stored in the database, with atomic claims, exponential backoff, recovery of stuck locks and deduplication. An hourly cleanup removes orphan uploads older than 7 days.
- **Orders.** `orders/create` links designs to order line items idempotently and queues print rendering. A reorder or a second line with the same design gets its own frozen copy. `orders/cancelled` marks designs cancelled, and `refunds/create` takes fully refunded lines out of the print queue. Print file links are written to the order's app-owned `$app:print_files` metafield.
- **Privacy.** Compliance webhooks: customer data request (logged), customer redact (anonymizes the customer's designs), shop redact (deletes the shop's files, designs, templates, jobs and sessions).
- **Storage.** Local disk or any S3-compatible bucket. Files are served only through HMAC-signed, expiring links with `nosniff` and a sandbox CSP.
- **Logging.** Structured JSON logs, level set by `LOG_LEVEL`.
- **Product tag.** A `customizable` tag is kept in sync so the theme can show a badge.

### Theme (`themes/typetees-theme`)

Green and white, Online Store 2.0, all text translatable, all sections configurable in the theme editor.

- **Global:** announcement bar, sticky header with mega menu (three-level menus, optional promo image), predictive search (keyboard and ARIA listbox), account and cart icons, mobile drawer menu, footer with menus, newsletter, social links, policy links and payment icons.
- **Home:** hero, How it works, featured collection, customizer promo, collection list, brand promises, testimonials, FAQ (with FAQ structured data), newsletter.
- **Collection:** banner, filters (list, swatch, price range; Search & Discovery app), sorting, active filter chips, pagination, in-place updates with back-button support.
- **Product:** media gallery (images, video, 3D), variant picker with availability, price and stock, quantity, AJAX add to cart, dynamic checkout, highlights, collapsible tabs, share, recommendations, and the slot for the customizer app block. Hidden `_` properties are never shown.
- **Cart:** page and drawer share line rendering. Quantity changes, remove, order note, free shipping progress bar and design badges, with empty states.
- **Other pages:** search (with filters), about, contact form, FAQ, blog and article (comments), 404, password, gift card.
- **States:** loading (busy buttons, skeletons, dimmed results), empty, error (inline and toast) and success.

## 2. Architecture

```
Customer browser
  └─ Theme (Liquid) + Typetees customizer app block (JS bundle, CSS)
        │  /apps/typetees/* (Shopify app proxy, signed)
        ▼
Shopify ──► Customizer app (React Router server)
              ├─ Proxy routes: designs, uploads, fonts
              ├─ Admin routes (embedded, App Bridge, session tokens)
              ├─ Webhooks: orders/create, orders/cancelled, app/*, compliance
              ├─ Prisma → database (SQLite in dev)
              ├─ Storage → local disk or S3-compatible
              └─ In-process worker → render_design, cleanup_uploads jobs
                      └─ writes print files and the order metafield via Admin API
```

Shopify stays the source of truth for products, variants, prices, carts, checkout and orders. The app stores only templates, designs, files and jobs, and mirrors templates to the product metafield the storefront reads.

## 3. Shopify integration status

| Item | Status |
| --- | --- |
| `shopify app config validate` | Valid |
| Scopes and protected customer data | Granted on the dev store (`read_orders`, `write_orders`, `write_products`, `write_app_proxy`); webhook subscriptions register without errors |
| App proxy | Verified live: upload, save, load, signature check |
| Customizer block | Renders on the product page (extension host theme); add to cart carries `Design` and `_design_id` |
| Orders | Verified live with test orders #1001 and #1002: `orders/create` links designs, print PNG, PDF and mockup render, `$app:print_files` order metafield written; `orders/cancelled` marks designs cancelled |
| Theme on the dev store | Previewed as an unpublished development theme; key flows verified in a browser |
| App block in the Typetees theme | Added in the theme editor after `shopify app deploy`; Shopify strips unreleased app block references on `theme dev` sync |

## 4. Test results

- `npm run check`: all steps pass. Prisma validation, typecheck, lint, 98 tests (10 files), production build, theme check (66 files, no offenses), extension check (2 files, no offenses).
- **Test coverage:**
  - schema and validation rules
  - renderer
  - services (storage, signing, images, jobs, rate limits)
  - print pipeline (real PNG and PDF output)
  - the full customer journey from upload to save, order webhook, print files, order metafield, cancellation and compliance redaction (on a real SQLite database built from the migrations)
  - storefront proxy routes
  - admin templates and designs routes
  - webhooks
  - the storefront customizer UI in jsdom (26 tests)
- **Browser checks:**
  - the customizer UI in a local harness
  - the theme on the dev store at desktop and mobile widths (no horizontal overflow on the pages checked)

## 5. Known limitations

- **Database.** Development uses SQLite. For production, use PostgreSQL (see section 6). The migrations are SQLite SQL and need a fresh baseline for PostgreSQL.
- **Rate limiting** is in memory, per process. With several web replicas, limits apply per replica.
- **Background jobs** run inside the web process. Every replica can run the worker safely (claims are atomic), and `WORKER_ENABLED=false` turns it off on a replica.
- **Fonts** are the eight bundled families. More can be added from `@expo-google-fonts/*` in `app/customizer/fonts.ts`.
- **Customer accounts.** The theme links to Shopify's new customer accounts and doesn't include classic account templates.
- **Design ids in cart properties.** A design id is random and only appears in its owner's cart. An order that carries someone else's draft id would link that design, but ids aren't guessable or listed anywhere.
- **Not yet verified:** a storefront checkout with payment, the admin pages inside the Shopify admin, and the Docker build. See `DEVELOPMENT_PROGRESS.md`.

## 6. Production configuration

Environment variables are documented in `apps/typetees-customizer/.env.example`:
- `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_APP_URL`, `SCOPES`
- `FILE_SIGNING_SECRET`
- `STORAGE_DIR` or the `S3_*` variables
- `WORKER_ENABLED`, `LOG_LEVEL`

Recommended production setup:
- **Hosting:** a Node 22 host that keeps a process running (needed for the worker), with HTTPS. The included `Dockerfile` builds the server and runs `prisma migrate deploy` on start.
- **Database:** PostgreSQL. In `prisma/schema.prisma`, set `provider = "postgresql"` and `url = env("DATABASE_URL")`. Move the SQLite migrations aside, generate a new baseline with `prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script`, and apply it with `prisma migrate deploy`.
- **Files:** an S3-compatible bucket (private, no public ACL). The app serves files only through signed links.
- **Secrets:** a separate long random `FILE_SIGNING_SECRET`, stored in the host's secret manager.
- **Backups:** daily database snapshots with point-in-time recovery if the provider offers it, and bucket versioning or lifecycle rules for the file storage.
- **Monitoring:** collect the JSON logs. Alert on `job.failed` and `admin.sync_metafield_failed` events and on 5xx rates.

## 7. Deployment instructions (when approved)

None of these steps have been run. Each needs Ryan's go-ahead.

1. Provision the database, bucket and host, and set the environment variables.
2. Build and deploy the server (`docker build` from `apps/typetees-customizer`). Confirm `https://<app-url>/` responds.
3. Set `application_url` and the redirect URLs in `shopify.app.toml` to the production URL, then run `shopify app deploy`. This releases the app config (scopes, webhooks, app proxy, metafield definitions) and the theme app extension.
4. In the Partner Dashboard, request protected customer data access for order webhooks.
5. Install the app on the production store and approve the scopes.
6. Upload the theme as an unpublished theme (`shopify theme push --unpublished --store <prod>`), add the Typetees customizer block in the theme editor, then review it.

## 8. Launch checklist

- [x] Live dev store test: block renders, upload, save, add to cart, test order, print files, order metafield, cancellation.
- [ ] Place one storefront checkout with Shopify's test payment gateway on the dev store.
- [ ] Enable the customizer on the real products in the admin and check each mockup and print box.
- [ ] Set up menus (`main-menu`, `footer`), pages (`about`, `contact`, `faq` using the matching templates), policies, logo and social links.
- [ ] Set up Search & Discovery filters (Color, Size, Price).
- [ ] Production hosting, PostgreSQL, bucket and backups as in section 6.
- [ ] `shopify app deploy`, install on production, protected customer data approval.
- [ ] Push the theme unpublished, QA on mobile and desktop, then publish.
- [ ] Place a real test order and print from the generated files.
