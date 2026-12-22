/**
 * Economic Components Router — catalog
 *
 * Serves the atomic economic component library. The code library
 * (ATOMIC_ECONOMIC_COMPONENTS in ~/lib/economy/atomic-data) is the source of truth: the
 * builder, editor and calculations read it directly, and admins can't edit it. The
 * EconomicComponentData table only records how often each component is picked.
 *
 * - getAllComponents: the component catalog, with usage counts
 * - getAllTemplates: preset component sets
 */

import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { ECONOMIC_TEMPLATES } from "~/lib/economy/atomic-data";

import { getAllComponentsSchema, listCatalogComponents } from "~/server/shared/component-catalog";
import { getLibraryComponents } from "./serializer";

/**
 * Ensure the usage-count table has a row per component
 */
async function ensureSeeded(db: any) {
  try {
    const count = await db.economicComponentData.count();
    if (count === 0) {
      console.info("[economicComponents] Reference database is empty. Seeding components...");
      const components = getLibraryComponents();
      const dataToInsert = components.map((comp) => ({
        componentType: comp.type,
        name: comp.name,
        description: comp.description,
        category: comp.category,
        effectiveness: comp.effectiveness,
        synergies: JSON.stringify(comp.synergies),
        conflicts: JSON.stringify(comp.conflicts),
        governmentSynergies: JSON.stringify(comp.governmentSynergies),
        governmentConflicts: JSON.stringify(comp.governmentConflicts),
        taxImpact: JSON.stringify(comp.taxImpact),
        sectorImpact: JSON.stringify(comp.sectorImpact),
        employmentImpact: JSON.stringify(comp.employmentImpact),
        implementationCost: comp.implementationCost,
        maintenanceCost: comp.maintenanceCost,
        requiredCapacity: comp.requiredCapacity,
        color: comp.color,
        iconName: comp.type.toLowerCase(),
        metadata: JSON.stringify(comp.metadata),
        isActive: true,
        usageCount: 0,
      }));

      await db.economicComponentData.createMany({
        data: dataToInsert,
        skipDuplicates: true,
      });
      console.info(`[economicComponents] Successfully seeded ${dataToInsert.length} components.`);
    }
  } catch (error) {
    console.error("[economicComponents] Failed to self-seed reference database:", error);
  }
}

export const economicComponentsCatalogRouter = createTRPCRouter({
  /**
   * Get all economic components with optional filtering
   * Returns from database if available, falls back to ATOMIC_ECONOMIC_COMPONENTS
   *
   * Features:
   * - Category filtering
   * - Active/inactive filtering
   * - 7-field JSON parsing (synergies, conflicts, governmentSynergies, governmentConflicts,
   *   taxImpact, sectorImpact, employmentImpact)
   * - Automatic fallback to hardcoded data
   */
  getAllComponents: publicProcedure.input(getAllComponentsSchema).query(({ ctx, input }) =>
    listCatalogComponents({
      label: "economicComponents",
      library: getLibraryComponents,
      input,
      loadUsage: async () => {
        await ensureSeeded(ctx.db);
        return ctx.db.economicComponentData.findMany({
          select: { componentType: true, usageCount: true },
        });
      },
    })
  ),

  /**
   * Preset component sets from the code library (ECONOMIC_TEMPLATES), as the economy builder
   * offers them
   */
  getAllTemplates: publicProcedure.query(() => ({
    success: true,
    templates: ECONOMIC_TEMPLATES.map(({ id, name, description, components }) => ({
      id,
      name,
      description,
      components,
    })),
  })),
});
