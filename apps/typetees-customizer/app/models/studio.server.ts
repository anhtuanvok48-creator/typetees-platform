// Typetees Studio data housekeeping (Milestone 2). CRUD and admin flows come
// with the Studio UI milestone. This module holds what the existing app needs:
// shop/redact cleanup and applying an approved artwork version to a template.

import { Prisma } from "@prisma/client";
import db from "../db.server";
import { readTemplateConfig } from "../customizer/schema";
import { compileTemplateConfig } from "../studio/compile";

/**
 * Deletes every Studio row of a shop, locked versions included, inside one
 * transaction that sets the purge flag the lock triggers honour. Run before
 * deleteAllShopFiles (Studio rows reference stored files with RESTRICT).
 * Template snapshots are removed separately, after the shop's designs.
 */
export async function deleteStudioDataForShop(shop: string) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('typetees.studio_purge', 'on', true)`;
    // Milestone 6 application history first (it references artworks, versions and files).
    await tx.applicationEvent.deleteMany({ where: { shop } });
    const applications = await tx.productApplication.deleteMany({ where: { shop } });
    const mockups = await tx.generatedMockup.deleteMany({ where: { shop } });
    await tx.customizerTemplate.updateMany({ where: { shop, artworkVersionId: { not: null } }, data: { artworkVersionId: null } });
    const artworks = await tx.artwork.deleteMany({ where: { shop } });
    const mockupTemplates = await tx.mockupTemplate.deleteMany({ where: { shop } });
    const profiles = await tx.customizationProfile.deleteMany({ where: { shop } });
    const bases = await tx.productBase.deleteMany({ where: { shop } });
    return { applications: applications.count, mockups: mockups.count, artworks: artworks.count, mockupTemplates: mockupTemplates.count, profiles: profiles.count, bases: bases.count };
  });
}

/** Snapshots no design references any more (all of them after a shop's designs are gone). */
export async function deleteUnusedTemplateSnapshots(shop: string) {
  const { count } = await db.templateSnapshot.deleteMany({ where: { shop, designs: { none: {} } } });
  return count;
}

export class StudioStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StudioStateError";
  }
}

/**
 * Points a customizer template at an approved artwork version: compiles the
 * version (base production templates, master layers, profile zones) into the
 * template's config and records the link and variant map. Only locked,
 * approved versions of a locked base and profile can be applied, so the
 * compiled config never changes under existing designs. Does not sync the
 * storefront metafield: the caller does (syncTemplateMetafield).
 */
export async function applyArtworkVersionToTemplate(input: {
  shop: string;
  templateId: string;
  artworkVersionId: string;
  /** Shopify variant GID → ProductBaseVariant.id of the version's base. */
  variantMap?: Record<string, string>;
}) {
  const { shop } = input;
  const template = await db.customizerTemplate.findFirst({ where: { shop, id: input.templateId } });
  if (!template) throw new StudioStateError("Customizer template not found.");
  const version = await db.artworkVersion.findFirst({
    where: { id: input.artworkVersionId, artwork: { shop } },
    include: {
      layers: { include: { file: true } },
      productBase: { include: { productionTemplates: true, variants: true } },
      customizationProfile: { include: { zones: true } },
    },
  });
  if (!version) throw new StudioStateError("Artwork version not found.");
  if (!version.lockedAt || version.status !== "approved") throw new StudioStateError("Only approved (locked) artwork versions can be applied.");
  if (!version.productBase.lockedAt || version.productBase.status !== "active") throw new StudioStateError("The product base version must be active (locked).");
  const profile = version.customizationProfile;
  if (profile && (!profile.lockedAt || profile.status !== "active")) throw new StudioStateError("The customization profile version must be active (locked).");

  const variantMap = input.variantMap ?? {};
  const baseVariants = new Set(version.productBase.variants.filter((v) => v.enabled).map((v) => v.id));
  for (const [gid, id] of Object.entries(variantMap)) {
    if (!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(gid)) throw new StudioStateError(`Not a Shopify variant id: ${gid}`);
    if (!baseVariants.has(id)) throw new StudioStateError(`Variant ${gid} maps to a variant that isn't an enabled variant of this product base.`);
  }

  const config = compileTemplateConfig({
    shop,
    productionTemplates: version.productBase.productionTemplates,
    layers: version.layers,
    profile: profile ? { requireDesign: profile.requireDesign, zones: profile.zones } : null,
    current: readTemplateConfig(template.config),
  });
  // Keep the template's on/off state.
  const next = { ...config, enabled: template.enabled && config.enabled };
  const row = await db.customizerTemplate.update({
    where: { id: template.id },
    data: {
      config: JSON.stringify(next),
      artworkVersionId: version.id,
      studioVariantMap: Object.keys(variantMap).length ? variantMap : Prisma.DbNull,
    },
  });
  return { template: row, config: next };
}
