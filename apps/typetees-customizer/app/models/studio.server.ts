// Typetees Studio data housekeeping (Milestone 2). CRUD and admin flows come
// with the Studio UI milestone; this module only holds what the existing app
// needs now: removing a shop's Studio data on shop/redact.

import db from "../db.server";

/**
 * Deletes every Studio row of a shop, locked versions included, inside one
 * transaction that sets the purge flag the lock triggers honour. Run before
 * deleteAllShopFiles (Studio rows reference stored files with RESTRICT).
 * Template snapshots are removed separately, after the shop's designs.
 */
export async function deleteStudioDataForShop(shop: string) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('typetees.studio_purge', 'on', true)`;
    const mockups = await tx.generatedMockup.deleteMany({ where: { shop } });
    await tx.customizerTemplate.updateMany({ where: { shop, artworkVersionId: { not: null } }, data: { artworkVersionId: null } });
    const artworks = await tx.artwork.deleteMany({ where: { shop } });
    const mockupTemplates = await tx.mockupTemplate.deleteMany({ where: { shop } });
    const profiles = await tx.customizationProfile.deleteMany({ where: { shop } });
    const bases = await tx.productBase.deleteMany({ where: { shop } });
    return { mockups: mockups.count, artworks: artworks.count, mockupTemplates: mockupTemplates.count, profiles: profiles.count, bases: bases.count };
  });
}

/** Snapshots no design references any more (all of them after a shop's designs are gone). */
export async function deleteUnusedTemplateSnapshots(shop: string) {
  const { count } = await db.templateSnapshot.deleteMany({ where: { shop, designs: { none: {} } } });
  return count;
}
