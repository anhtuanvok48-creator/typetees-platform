# Review Manager operations (draft, completed in M6)

## Backups
- Production database: Railway Postgres with volume backups (Railway Pro). Before every migration in production: `pg_dump --format=custom` to a private location, checked with `pg_restore --list`.
- Review data is never deleted by the app (database triggers). The only destructive scripts are the `down.sql` files, which must never run in production without a fresh dump.

## Migrations
- `prisma migrate deploy` only (runs at container start via `npm run setup`). Never `migrate reset` or `db push` against a hosted database.
- Rollback: restore the pre-migration dump, or apply the migration's `down.sql` on a backed-up database, then redeploy the previous image.

## Rating summaries
- Rebuild from review records at any time: queue a `rebuild_rating_summary` job with an empty payload (all products) or `{ "productId": "gid://shopify/Product/..." }`.

## Webhooks
- Every delivery is in `webhook_events` (status RECEIVED / PROCESSED / FAILED / IGNORED). FAILED with `protected_data` or `access_denied` means a permission is missing: fix it in the Dev Dashboard, then re-queue `sync_order` for the affected orders.

## Open owner decisions affecting operations
- `shop/redact` currently only logs. Decide whether uninstalling the app should eventually delete all review data.
