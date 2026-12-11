/**
 * Verifies the Cloudflare R2 bucket with the app's own code, using a synthetic
 * test image (no customer data):
 *   upload → download (checksum) → signed app link (valid / tampered / expired)
 *   → anonymous access refused → delete → gone.
 *
 *   npm run r2:verify
 *
 * Settings come from .env.r2 and the keys from the macOS Keychain
 * (scripts/r2-keychain-setup.sh). Keys stay in this process's memory and are
 * never printed; errors are reported by name and HTTP status only.
 * The database is a throwaway in-memory Postgres, so nothing touches dev data.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const SERVICE = process.env.R2_KEYCHAIN_SERVICE || "typetees-r2-production";

function keychain(account: string): string {
  try {
    return execFileSync("security", ["find-generic-password", "-s", SERVICE, "-a", account, "-w"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    throw new Error(`No Keychain item ${SERVICE}/${account}. Run scripts/r2-keychain-setup.sh first.`);
  }
}

function loadSettings() {
  let text: string;
  try {
    text = readFileSync(".env.r2", "utf8");
  } catch {
    throw new Error("No .env.r2. Run scripts/r2-keychain-setup.sh first.");
  }
  for (const line of text.split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) process.env[m[1]] = m[2].trim();
  }
  process.env.S3_ACCESS_KEY_ID = keychain("S3_ACCESS_KEY_ID");
  process.env.S3_SECRET_ACCESS_KEY = keychain("S3_SECRET_ACCESS_KEY");
  // A one-off signing secret for this run; production uses its own in Railway.
  process.env.FILE_SIGNING_SECRET = randomBytes(32).toString("hex");
  process.env.SHOPIFY_APP_URL = "https://r2-verify.invalid";
}

// Never let a key reach the output, even inside an error message.
const redact = (text: string) =>
  [process.env.S3_SECRET_ACCESS_KEY, process.env.S3_ACCESS_KEY_ID].reduce<string>(
    (out, secret) => (secret ? out.split(secret).join("[redacted]") : out),
    text,
  );

const describeError = (err: unknown) => {
  const e = err as { name?: string; code?: string; Code?: string; cause?: { code?: string }; $metadata?: { httpStatusCode?: number } };
  const code = e?.Code ?? e?.code ?? e?.cause?.code;
  return [e?.name ?? "Error", code && code !== e?.name ? code : "", e?.$metadata?.httpStatusCode ? `HTTP ${e.$metadata.httpStatusCode}` : ""]
    .concat(redact(String((e as { message?: string })?.message ?? "")).slice(0, 200))
    .filter(Boolean)
    .join(", ");
};

const results: { step: string; ok: boolean; detail: string }[] = [];
function record(step: string, ok: boolean, detail = "") {
  results.push({ step, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}${detail ? ` - ${detail}` : ""}`);
}

async function main() {
  loadSettings();
  const { createTestDb } = await import("../app/test/test-db");
  const testDb = await createTestDb();
  process.env.DATABASE_URL = testDb.url;

  const sharp = (await import("sharp")).default;
  const { storage } = await import("../app/services/storage.server");
  const { signedFileUrl, signFile } = await import("../app/services/signing.server");
  const { loader } = await import("../app/routes/files.$id");
  const prisma = (await import("../app/db.server")).default;

  const backend = storage();
  record("Storage backend is R2 (S3 API)", backend.name === "s3", `bucket ${process.env.S3_BUCKET}`);

  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#0B7A3E" } }).png().toBuffer();
  const sha = createHash("sha256").update(png).digest("hex");
  const key = `r2-verify/${randomUUID()}.png`;
  let uploaded = false;

  try {
    try {
      await backend.put(key, png, "image/png");
      uploaded = true;
      record("Upload", true, `${png.length} bytes to ${process.env.S3_PREFIX ?? ""}${key}`);
    } catch (err) {
      record("Upload", false, describeError(err));
      return;
    }

    const back = await backend.get(key).catch((err) => (record("Download", false, describeError(err)), null));
    if (back) record("Download matches upload", createHash("sha256").update(back).digest("hex") === sha, "sha256 compared");

    const file = await prisma.storedFile.create({
      data: { shop: "r2-verify.invalid", kind: "upload", storageKey: key, mimeType: "image/png", bytes: png.length, width: 64, height: 64, sha256: sha },
    });
    const call = (url: string) => loader({ request: new Request(url), params: { id: file.id }, context: {} } as never);

    const good = await call(signedFileUrl(file.id, 60));
    const body = Buffer.from(await good.arrayBuffer());
    record("Signed app link serves the file", good.status === 200 && createHash("sha256").update(body).digest("hex") === sha, `HTTP ${good.status}, expires in 60 s`);

    const tampered = signedFileUrl(file.id, 60).replace(/sig=[^&]+/, "sig=AAAA");
    record("Tampered link is refused", (await call(tampered)).status === 403);

    const { exp, sig } = signFile(file.id, -5);
    const expired = `https://r2-verify.invalid/files/${file.id}?exp=${exp}&sig=${encodeURIComponent(sig)}`;
    record("Expired link is refused", (await call(expired)).status === 403);

    const account = process.env.R2_ACCOUNT_ID;
    const objectPath = `${(process.env.S3_PREFIX ?? "").replace(/\/+$/, "")}/${key}`.replace(/^\//, "");
    const anon = await fetch(`https://${account}.r2.cloudflarestorage.com/${process.env.S3_BUCKET}/${objectPath}`);
    record("Anonymous access to the bucket is refused", anon.status === 400 || anon.status === 401 || anon.status === 403, `HTTP ${anon.status}`);
  } finally {
    if (uploaded) {
      try {
        await backend.delete(key);
        const gone = (await backend.get(key)) === null;
        record("Delete", gone, gone ? "object no longer exists" : "object still present");
      } catch (err) {
        record("Delete", false, describeError(err));
      }
    }
    await prisma.$disconnect();
    await testDb.cleanup();
  }
}

main()
  .catch((err) => record("Run", false, err instanceof Error && !("$metadata" in err) ? err.message : describeError(err)))
  .finally(() => {
    const failed = results.filter((r) => !r.ok).length;
    console.log(failed ? `\n${failed} check(s) failed.` : "\nAll R2 checks passed.");
    process.exit(failed ? 1 : 0);
  });
