// src/server/api/routers/militaryEquipment.ts
// Phase 6: Military Equipment Catalog Migration

import * as z from "zod";
import { TRPCError } from "@trpc/server";
import { createTRPCRouter, publicProcedure, adminProcedure } from "~/server/api/trpc";
import { adminAuditTrail } from "~/server/shared/admin-audit";

const { auditSuccess, auditedMutation } = adminAuditTrail(
  "military_manufacturer",
  "MILITARY_EQUIPMENT",
  "MilitaryEquipment"
);

/** Catalog rows name their maker by its key; ones added by hand may carry its name. */
const madeBy = (maker: { key: string; name: string }) => (item: { manufacturer: string }) =>
  item.manufacturer === maker.key || item.manufacturer === maker.name;

const foundedYear = z.number().int().min(1000).max(2100).nullish();

/**
 * Military Equipment Catalog Router
 *
 * Provides API endpoints for querying and managing military equipment catalog data,
 * manufacturers, and procurement analytics.
 *
 * Public endpoints: Query catalog, track usage
 * Admin endpoints: CRUD operations with audit logging
 * Analytics endpoints: Usage statistics and trends
 */
export const militaryEquipmentManufacturersRouter = createTRPCRouter({
  /**
   * Get all manufacturers with optional specialty filter
   */
  getManufacturers: publicProcedure
    .input(
      z.object({
        specialty: z.string().optional(),
        /** Left out: active and inactive ones. */
        isActive: z.boolean().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      try {
        const [manufacturers, catalog] = await Promise.all([
          ctx.db.defenseManufacturer.findMany({
            where: {
              isActive: input.isActive,
              ...(input.specialty ? { specialty: { contains: input.specialty } } : {}),
            },
            orderBy: { name: "asc" },
          }),
          ctx.db.militaryEquipmentCatalog.findMany({
            where: { isActive: true },
            select: { manufacturer: true },
          }),
        ]);

        return manufacturers.map((mfr) => ({
          ...mfr,
          equipmentCount: catalog.filter(madeBy(mfr)).length,
        }));
      } catch (error) {
        console.error("[MILITARY_EQUIPMENT] Failed to get manufacturers:", error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to retrieve manufacturers",
          cause: error,
        });
      }
    }),

  /**
   * Admin: Create manufacturer
   */
  createManufacturer: adminProcedure
    .input(
      z.object({
        name: z.string().min(1).max(200),
        country: z.string().min(1).max(100),
        specialty: z.string().optional(),
        founded: foundedYear,
        description: z.string().nullish(),
        isActive: z.boolean().optional().default(true),
      })
    )
    .mutation(({ ctx, input }) =>
      auditedMutation(
        ctx,
        {
          action: "create",
          label: "create manufacturer",
          input,
          failureMessage: "Failed to create manufacturer",
        },
        async () => {
          const manufacturer = await ctx.db.defenseManufacturer.create({
            data: {
              key: input.name.toLowerCase().replace(/\s+/g, "-"),
              name: input.name,
              country: input.country,
              specialty: input.specialty || "",
              founded: input.founded,
              description: input.description,
              isActive: input.isActive ?? true,
            },
          });

          await auditSuccess(
            ctx,
            "create",
            {
              manufacturerId: manufacturer.id,
              name: manufacturer.name,
              country: manufacturer.country,
            },
            `created manufacturer: ${manufacturer.name} (${manufacturer.id})`
          );

          return {
            success: true,
            manufacturer,
          };
        }
      )
    ),

  /**
   * Admin: Update manufacturer
   */
  updateManufacturer: adminProcedure
    .input(
      z.object({
        id: z.string().cuid(),
        name: z.string().min(1).max(200).optional(),
        country: z.string().min(1).max(100).optional(),
        specialty: z.string().optional(),
        founded: foundedYear,
        description: z.string().nullish(),
        isActive: z.boolean().optional(),
      })
    )
    .mutation(({ ctx, input }) =>
      auditedMutation(
        ctx,
        {
          action: "update",
          label: "update manufacturer",
          input,
          failureMessage: "Failed to update manufacturer",
          passThroughTrpc: true,
        },
        async () => {
          // Verify manufacturer exists
          const existing = await ctx.db.defenseManufacturer.findUnique({
            where: { id: input.id },
          });

          if (!existing) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Manufacturer not found",
            });
          }

          const updateData: any = { updatedAt: new Date() };
          if (input.name !== undefined) updateData.name = input.name;
          if (input.country !== undefined) updateData.country = input.country;
          if (input.specialty !== undefined) updateData.specialty = input.specialty;
          if (input.founded !== undefined) updateData.founded = input.founded;
          if (input.description !== undefined) updateData.description = input.description;
          if (input.isActive !== undefined) updateData.isActive = input.isActive;

          const manufacturer = await ctx.db.defenseManufacturer.update({
            where: { id: input.id },
            data: updateData,
          });

          await auditSuccess(
            ctx,
            "update",
            {
              manufacturerId: manufacturer.id,
              name: manufacturer.name,
              changes: Object.keys(updateData),
            },
            `updated manufacturer: ${manufacturer.name} (${manufacturer.id})`
          );

          return {
            success: true,
            manufacturer,
          };
        }
      )
    ),

  /**
   * Get manufacturer statistics
   */
  getManufacturerStats: publicProcedure.query(async ({ ctx }) => {
    try {
      const manufacturers = await ctx.db.defenseManufacturer.findMany({
        where: { isActive: true },
      });

      const allEquipment = await ctx.db.militaryEquipmentCatalog.findMany({
        where: { isActive: true },
        select: {
          manufacturer: true,
          category: true,
          usageCount: true,
          technologyLevel: true,
        },
      });

      const stats = manufacturers.map((mfr) => {
        const mfrEquipment = allEquipment.filter(madeBy(mfr));

        const totalUsage = mfrEquipment.reduce((sum, eq) => sum + eq.usageCount, 0);
        const avgTechLevel =
          mfrEquipment.length > 0
            ? mfrEquipment.reduce((sum, eq) => sum + eq.technologyLevel, 0) / mfrEquipment.length
            : 0;

        const categoryDistribution = mfrEquipment.reduce(
          (acc, eq) => {
            acc[eq.category] = (acc[eq.category] || 0) + 1;
            return acc;
          },
          {} as Record<string, number>
        );

        return {
          id: mfr.id,
          name: mfr.name,
          country: mfr.country,
          specialty: mfr.specialty,
          equipmentCount: mfrEquipment.length,
          totalUsage,
          avgTechLevel: Math.round(avgTechLevel * 10) / 10,
          categoryDistribution,
          marketShare: 0, // Will be calculated after
        };
      });

      // Calculate market share
      const totalMarketUsage = stats.reduce((sum, s) => sum + s.totalUsage, 0);
      stats.forEach((s) => {
        s.marketShare =
          totalMarketUsage > 0 ? Math.round((s.totalUsage / totalMarketUsage) * 1000) / 10 : 0;
      });

      stats.sort((a, b) => b.totalUsage - a.totalUsage);

      return {
        manufacturers: stats,
        totalManufacturers: stats.length,
        totalEquipment: stats.reduce((sum, s) => sum + s.equipmentCount, 0),
        totalUsage: totalMarketUsage,
      };
    } catch (error) {
      console.error("[MILITARY_EQUIPMENT] Failed to get manufacturer stats:", error);
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to retrieve manufacturer statistics",
        cause: error,
      });
    }
  }),
});
