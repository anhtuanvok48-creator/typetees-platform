// Railway infrastructure for the Typetees customizer app (production).
//
// Applied to Railway project "typetees" (production environment). See docs/DEPLOYMENT.md.
//
//   railway login && railway link          # link this repo to the Railway project
//   railway config plan                    # read-only: shows what would change
//   railway config apply                   # creates/updates resources (billable)
//
// Secrets are declared with preserve(): their values are set once in Railway
// (dashboard or `railway variables --set`) and never live in this repository.
import { defineRailway, github, postgres, preserve, project, service } from "railway/iac";

const APP = "apps/typetees-customizer";

export default defineRailway(() => {
  const db = postgres("postgres");

  // TODO(before plan): replace with the GitHub repository Railway deploys from.
  const source = github("anhtuanvok48-creator/typetees-platform", { branch: "main", rootDirectory: APP });
  const build = {
    builder: "DOCKERFILE" as const,
    // Verify with `railway config plan` whether this is relative to the repo
    // root or to rootDirectory; Railway's docs don't say.
    dockerfilePath: "Dockerfile",
    // No watchPatterns: `railway up --path-as-root` uploads have paths relative to
    // the app folder, so an `apps/...` pattern made Railway skip those builds.
  };

  // Shared by web and worker. Secrets: preserve() = value set in Railway, not here.
  const common = {
    NODE_ENV: "production",
    DATABASE_URL: db.env.DATABASE_URL,
    SHOPIFY_API_KEY: preserve(),
    SHOPIFY_API_SECRET: preserve(),
    SHOPIFY_APP_URL: preserve(),
    SCOPES: "write_products,write_orders,read_orders,write_app_proxy",
    FILE_SIGNING_SECRET: preserve(),
    // Cloudflare R2 (S3-compatible). The bucket is private; files are served
    // only through signed app links and the authenticated admin.
    S3_BUCKET: "typetees-production-files",
    S3_REGION: "auto",
    R2_ACCOUNT_ID: preserve(),
    S3_ACCESS_KEY_ID: preserve(),
    S3_SECRET_ACCESS_KEY: preserve(),
    S3_PREFIX: "typetees/",
    DRAFT_RETENTION_DAYS: "90",
    LOG_LEVEL: "info",
  };

  const web = service("web", {
    source,
    build,
    // Migrations run once per deploy, before the new version takes traffic.
    preDeploy: "npx prisma migrate deploy",
    start: "npm run start",
    healthcheck: "/healthz",
    healthcheckTimeout: 60,
    replicas: 1,
    // Custom domain app.typetees.com is added with `railway domain` (IaC can't
    // register custom domains); its DNS CNAME lives in the Shopify domain settings.
    env: { ...common, WORKER_ENABLED: "false" },
  });

  const worker = service("worker", {
    source,
    build,
    start: "npm run worker",
    replicas: 1,
    env: { ...common, WORKER_ENABLED: "true" },
  });

  return project("typetees", { resources: [db, web, worker] });
});
