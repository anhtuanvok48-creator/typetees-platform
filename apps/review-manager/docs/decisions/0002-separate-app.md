# 0002: Review Manager is a separate Shopify custom app

Date: 2026-12-19. Status: accepted by Ryan (decision card in the project thread).

- New app in `apps/review-manager`, its own Dev Dashboard app, its own PostgreSQL database, Railway services, app proxy path (`/apps/reviews`) and theme app extension.
- The Customizer app (`apps/typetees-customizer`, protected by CLAUDE.md section 3), Studio and the Creative Platform are not modified. Patterns (webhook intake, proxy signature check, job queue, PGlite tests) are copied, not imported.
- Same stack as the Customizer app (React Router 7, `@shopify/shopify-app-react-router` 4, Prisma 6, PostgreSQL, Vitest) so deployment and operations are the same.
- Alternatives rejected: a module inside the Customizer app (changes a protected production app and needs new scopes on it); a module of the Creative Platform (ties the review launch to that platform's cutover).
