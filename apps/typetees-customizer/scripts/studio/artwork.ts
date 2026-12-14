/**
 * Typetees Studio artworks from the command line (dev store only): create a
 * new artwork, add a new version of one, or list them. Made for an AI agent
 * or a developer to run instead of clicking through the Studio admin.
 *
 *   npm run studio:artwork -- list
 *   npm run studio:artwork -- new --title "Cat Mom Mug" --master ./cat-mom.png [--base mug-11oz-two-tone]
 *                               [--key cat-mom-mug] [--profile mood-name] [--type panel_set] [--notes "..."] [--approve]
 *   npm run studio:artwork -- version --artwork cat-mom-mug --master ./cat-mom-v2.png [--notes "..."] [--approve]
 *   npm run studio:artwork -- spec [--base mug-11oz-two-tone] [--profile mood-name] [--out ./specs]
 *
 * "spec" writes the base's design spec (Markdown) and a layout guide (PNG) for
 * designing by hand or with an AI image model. Masters may be PNG, JPG or WebP
 * at the print area's proportions and at least 300 dpi; Studio scales them to
 * the exact master size.
 *
 * --master takes a file path when the base has one print area, or
 * <area>=<path> (repeatable) for several areas.
 *
 * Writes only the local Studio database and local file storage:
 * - refuses unless the shop in .shopify/project.json is the dev store;
 * - refuses unless DATABASE_URL points at localhost;
 * - never calls Shopify. Rendering mockups and applying to a product stay in
 *   the Studio admin (Render mockups, then Prepare + Apply on the application).
 * - Prints no secrets.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import path from "node:path";
import { devStore } from "../dev-admin";
import db from "../../app/db.server";
import { approveArtworkVersion, ArtworkVersionError, createArtwork, createArtworkVersion, designSpecInput, masterPixels } from "../../app/models/studio-admin.server";
import { designGuideSvg, designSpecMarkdown, specFileName } from "../../app/studio/design-spec";

const DEV = "typetees-development.myshopify.com";
const LOCAL_DB = /^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\//;

function args() {
  const [cmd = "", ...rest] = process.argv.slice(2);
  const flags: Record<string, string[]> = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith("--")) throw new Error(`Unexpected argument: ${a}`);
    const name = a.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith("--")) (flags[name] ??= []).push("true");
    else (flags[name] ??= []).push(rest[++i]);
  }
  const one = (n: string) => flags[n]?.at(-1);
  return { cmd, flags, one };
}

function readMasters(values: string[], areas: string[]) {
  const masters: Record<string, Buffer> = {};
  for (const v of values) {
    const m = /^([a-z0-9_-]+)=(.+)$/.exec(v);
    const [area, file] = m ? [m[1], m[2]] : areas.length === 1 ? [areas[0], v] : [null, v];
    if (!area) throw new Error(`This base has several print areas (${areas.join(", ")}): use --master <area>=<path>.`);
    masters[area] = readFileSync(path.resolve(file));
  }
  return masters;
}

async function main() {
  const { cmd, flags, one } = args();
  const shop = devStore();
  if (shop !== DEV) throw new Error(`Refusing: ${shop} is not the dev store.`);
  if (!LOCAL_DB.test(process.env.DATABASE_URL ?? "")) throw new Error("Refusing: DATABASE_URL is not a local database.");
  const by = "script studio:artwork";

  if (cmd === "list") {
    const artworks = await db.artwork.findMany({
      where: { shop },
      orderBy: { createdAt: "asc" },
      include: { versions: { orderBy: { version: "asc" }, include: { productBase: { select: { key: true } }, _count: { select: { generatedMockups: true } } } } },
    });
    for (const a of artworks) {
      console.log(`${a.key}  "${a.title}"  ${a.status}  id ${a.id}`);
      for (const v of a.versions) console.log(`  v${v.version}  ${v.status}${v.lockedAt ? " (locked)" : ""}  base ${v.productBase.key}  mockups ${v._count.generatedMockups}`);
    }
    return;
  }

  if (cmd === "new") {
    const title = one("title");
    if (!title) throw new Error("--title is required.");
    const baseKey = one("base") ?? "mug-11oz-two-tone";
    const base = await db.productBase.findFirst({ where: { shop, key: baseKey }, orderBy: { version: "desc" }, include: { productionTemplates: true } });
    if (!base) throw new Error(`No product base "${baseKey}".`);
    if (!flags.master?.length) {
      const sizes = base.productionTemplates.map((t) => `${t.areaKey} ${masterPixels(t).width}×${masterPixels(t).height} px`).join(", ");
      throw new Error(`--master is required (PNG: ${sizes}).`);
    }
    const masters = readMasters(flags.master, base.productionTemplates.map((t) => t.areaKey));
    const artwork = await createArtwork(shop, { title, key: one("key"), baseKey, profileKey: one("profile") ?? null, artworkType: one("type"), masters, notes: one("notes"), createdBy: by });
    const v1 = artwork.versions[0];
    const approved = one("approve") === "true" ? (await approveArtworkVersion(shop, v1.id)).version : v1;
    report(artwork.id, artwork.key, approved.version, approved.status);
    return;
  }

  if (cmd === "version") {
    const key = one("artwork");
    if (!key) throw new Error("--artwork <key> is required.");
    const artwork = await db.artwork.findUnique({
      where: { shop_key: { shop, key } },
      include: { versions: { orderBy: { version: "desc" }, take: 1, include: { layers: true } } },
    });
    if (!artwork) throw new Error(`No artwork "${key}".`);
    if (!flags.master?.length) throw new Error("--master is required.");
    const areas = artwork.versions[0]?.layers.filter((l) => l.role === "master").map((l) => l.areaKey) ?? [];
    const created = await createArtworkVersion(shop, artwork.id, { masters: readMasters(flags.master, areas), notes: one("notes"), createdBy: by });
    const approved = one("approve") === "true" ? (await approveArtworkVersion(shop, created.id)).version : created;
    report(artwork.id, artwork.key, approved.version, approved.status);
    return;
  }

  if (cmd === "spec") {
    const baseKey = one("base") ?? "mug-11oz-two-tone";
    const base = await db.productBase.findFirst({ where: { shop, key: baseKey, status: "active" }, orderBy: { version: "desc" } });
    if (!base) throw new Error(`No active product base "${baseKey}".`);
    const input = await designSpecInput(shop, base.id, one("profile") ?? null);
    if (!input) throw new Error("Product base not found.");
    const out = path.resolve(one("out") ?? ".");
    mkdirSync(out, { recursive: true });
    const md = path.join(out, specFileName(input, "md"));
    const png = path.join(out, specFileName(input, "png"));
    writeFileSync(md, designSpecMarkdown(input));
    writeFileSync(png, await sharp(Buffer.from(designGuideSvg(input))).png().toBuffer());
    console.log(`Wrote ${md}\nWrote ${png}`);
    return;
  }

  throw new Error('Use "list", "new", "version" or "spec". See the header of scripts/studio/artwork.ts.');
}

function report(artworkId: string, key: string, version: number, status: string) {
  console.log(`Created ${key} v${version} (${status}).`);
  console.log(`Studio: /app/studio/artworks/${artworkId}`);
  console.log(
    status === "draft"
      ? "Next: Approve and lock it, render mockups, then Prepare + Apply on the product's application."
      : "Next: render mockups, then Prepare + Apply on the product's application.",
  );
}

main()
  .catch((err) => {
    console.error(err instanceof ArtworkVersionError || err instanceof Error ? `Error: ${err.message}` : err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
