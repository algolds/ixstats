/**
 * Government Components Router — catalog
 *
 * Serves the atomic government component library. The code library (ATOMIC_COMPONENTS in
 * ~/lib/government/atomic-data) is the source of truth: the builder, editor and
 * calculations read it directly, and admins can't edit it. The GovernmentComponentData
 * table only records how often each component is picked.
 */

import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { getAllComponentsSchema, listCatalogComponents } from "~/server/shared/component-catalog";
import { getLibraryComponents, getLibraryRows } from "./serializer";

/**
 * Ensure the usage-count table has a row per component
 */
async function ensureSeeded(db: any) {
  try {
    const count = await db.governmentComponentData.count();
    if (count === 0) {
      console.info("[governmentComponents] Reference database is empty. Seeding components...");
      const dataToInsert = getLibraryRows();
      await db.governmentComponentData.createMany({
        data: dataToInsert,
        skipDuplicates: true,
      });
      console.info(`[governmentComponents] Successfully seeded ${dataToInsert.length} components.`);
    }
  } catch (error) {
    console.error("[governmentComponents] Failed to self-seed reference database:", error);
  }
}

export const governmentComponentsCatalogRouter = createTRPCRouter({
  /**
   * Get all government components with optional filtering
   * Returns from database if available, falls back to ATOMIC_COMPONENTS
   */
  getAllComponents: publicProcedure.input(getAllComponentsSchema).query(({ ctx, input }) =>
    listCatalogComponents({
      label: "governmentComponents",
      library: getLibraryComponents,
      input,
      loadUsage: async () => {
        await ensureSeeded(ctx.db);
        return ctx.db.governmentComponentData.findMany({
          select: { componentType: true, usageCount: true },
        });
      },
    })
  ),
});
