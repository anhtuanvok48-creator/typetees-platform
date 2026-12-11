// Startup checks for production configuration. Problems that would lose data or
// break signed links are errors; the rest are warnings. Logged once at boot.
import { log } from "./logger.server";

export interface ConfigIssue {
  level: "error" | "warn";
  message: string;
}

export function productionConfigIssues(env: NodeJS.ProcessEnv = process.env): ConfigIssue[] {
  if (env.NODE_ENV !== "production") return [];
  const issues: ConfigIssue[] = [];
  const need = (name: string, why: string) => {
    if (!env[name]) issues.push({ level: "error", message: `${name} is not set: ${why}` });
  };
  need("SHOPIFY_API_KEY", "the app can't authenticate with Shopify.");
  need("SHOPIFY_API_SECRET", "webhooks, the app proxy and sessions can't be verified.");
  need("SHOPIFY_APP_URL", "OAuth redirects and file links will be wrong.");

  const appUrl = env.SHOPIFY_APP_URL ?? "";
  if (/trycloudflare\.com|ngrok|localhost|127\.0\.0\.1|example\.com/i.test(appUrl)) {
    issues.push({ level: "error", message: `SHOPIFY_APP_URL (${appUrl}) is a development or placeholder address.` });
  }
  if (!env.FILE_SIGNING_SECRET) {
    issues.push({ level: "warn", message: "FILE_SIGNING_SECRET is not set; file links are signed with SHOPIFY_API_SECRET." });
  } else if (env.FILE_SIGNING_SECRET.length < 32) {
    issues.push({ level: "error", message: "FILE_SIGNING_SECRET is shorter than 32 characters." });
  }
  if (!env.S3_BUCKET && !env.STORAGE_DIR) {
    issues.push({ level: "warn", message: "Files are stored in ./storage. Set S3_BUCKET, or STORAGE_DIR on a persistent volume." });
  }
  if (env.S3_BUCKET && (!env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY)) {
    issues.push({ level: "warn", message: "S3_BUCKET is set without S3_ACCESS_KEY_ID/S3_SECRET_ACCESS_KEY; relying on the host's default AWS credentials." });
  }
  // prisma/schema.prisma still uses SQLite (file:dev.sqlite); see docs/PRODUCTION_READINESS_AUDIT.md.
  issues.push({ level: "warn", message: "The database is SQLite. Use it only on a single instance with a persistent, backed-up volume." });
  return issues;
}

export function checkProductionConfig() {
  for (const issue of productionConfigIssues()) log[issue.level]("config.issue", { message: issue.message });
}
