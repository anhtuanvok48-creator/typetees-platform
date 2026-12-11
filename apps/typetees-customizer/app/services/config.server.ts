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
  if (/trycloudflare\.com|ngrok|localhost|127\.0\.0\.1|example\.com|\.invalid\b/i.test(appUrl)) {
    issues.push({ level: "error", message: `SHOPIFY_APP_URL (${appUrl}) is a development or placeholder address.` });
  }
  if (!env.FILE_SIGNING_SECRET) {
    issues.push({ level: "warn", message: "FILE_SIGNING_SECRET is not set; file links are signed with SHOPIFY_API_SECRET." });
  } else if (env.FILE_SIGNING_SECRET.length < 32) {
    issues.push({ level: "error", message: "FILE_SIGNING_SECRET is shorter than 32 characters." });
  }
  if (!env.S3_BUCKET && !env.STORAGE_DIR) {
    issues.push({ level: "error", message: "No file storage: set S3_BUCKET (Cloudflare R2), or STORAGE_DIR on a persistent volume. ./storage is lost on redeploy." });
  }
  if (env.S3_BUCKET) {
    if (!env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
      issues.push({ level: "error", message: "S3_BUCKET is set without S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY." });
    }
    if (!env.S3_ENDPOINT && !env.R2_ACCOUNT_ID) {
      issues.push({ level: "warn", message: "Neither R2_ACCOUNT_ID nor S3_ENDPOINT is set; using AWS S3 endpoints." });
    }
  }

  const db = env.DATABASE_URL ?? "";
  if (!db) {
    issues.push({ level: "error", message: "DATABASE_URL is not set." });
  } else if (!/^postgres(ql)?:\/\//.test(db)) {
    issues.push({ level: "error", message: "DATABASE_URL must be a PostgreSQL URL." });
  } else if (/@(localhost|127\.0\.0\.1)[:/]/.test(db)) {
    issues.push({ level: "error", message: "DATABASE_URL points at localhost; use the Railway Postgres reference variable." });
  }
  if (env.WORKER_ENABLED !== "false" && env.RAILWAY_SERVICE_NAME && !/worker/i.test(env.RAILWAY_SERVICE_NAME)) {
    issues.push({ level: "warn", message: "The web service is also running the render worker. Set WORKER_ENABLED=false and run the worker service." });
  }
  return issues;
}

export function checkProductionConfig() {
  for (const issue of productionConfigIssues()) log[issue.level]("config.issue", { message: issue.message });
}
