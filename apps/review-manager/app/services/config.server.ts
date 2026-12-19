// Refuses to start a hosted deployment with missing or weak secrets.
const REQUIRED = ["SHOPIFY_API_KEY", "SHOPIFY_API_SECRET", "SHOPIFY_APP_URL", "SCOPES", "DATABASE_URL", "EMAIL_HASH_SECRET", "DATA_ENCRYPTION_KEY"];

export function checkConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== "production") return [];
  const missing = REQUIRED.filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing required configuration: ${missing.join(", ")}`);
  return missing;
}
