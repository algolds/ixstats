// src/server/api/routers/economicArchetypes.ts
// Economic Archetypes API Router - Phase 3 Migration
// Provides CRUD operations and analytics for economic archetype system

import * as z from "zod";
import { createTRPCRouter, adminProcedure } from "~/server/api/trpc";
import { TRPCError } from "@trpc/server";
import type { EconomicArchetype as PrismaArchetype } from "@prisma/client";
import { logAdminAction } from "~/server/shared/admin-audit";
import { parseArchetypeFields } from "./serializer";

/** Row plus its decoded JSON columns. */
function parseArchetypeJSON(archetype: PrismaArchetype) {
  return { ...archetype, ...parseArchetypeFields(archetype) };
}

/**
 * Zod schema for archetype creation/update
 * Validates input data structure
 */
const archetypeInputSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  description: z.string().min(1),
  region: z.string().min(1),
  era: z.enum(["modern", "historical"]),
  characteristics: z.array(z.string()),
  economicComponents: z.array(z.string()),
  governmentComponents: z.array(z.string()),
  taxProfile: z.object({
    corporateRate: z.number().min(0).max(100),
    incomeRate: z.number().min(0).max(100),
    consumptionRate: z.number().min(0).max(100),
    revenueEfficiency: z.number().min(0).max(1),
  }),
  sectorFocus: z.record(z.string(), z.number()),
  employmentProfile: z.object({
    unemploymentRate: z.number().min(0).max(100),
    laborParticipation: z.number().min(0).max(100),
    wageGrowth: z.number(),
  }),
  growthMetrics: z.object({
    gdpGrowth: z.number(),
    innovationIndex: z.number().min(0).max(100),
    competitiveness: z.number().min(0).max(100),
    stability: z.number().min(0).max(100),
  }),
  strengths: z.array(z.string()),
  challenges: z.array(z.string()),
  culturalFactors: z.array(z.string()),
  modernExamples: z.array(z.string()),
  recommendations: z.array(z.string()),
  implementationComplexity: z.preprocess(
    (value) => (typeof value === "string" ? value.toLowerCase() : value),
    z.enum(["low", "medium", "high"])
  ),
  historicalContext: z.string(),
});

/** The audit columns every archetype change shares; the address is the first forwarded hop. */
const archetypeAudit = (
  headers: Headers,
  archetype: Pick<PrismaArchetype, "id" | "name">,
  adminId: string | null | undefined
) => ({
  targetType: "economic_archetype",
  targetId: archetype.id,
  targetName: archetype.name,
  adminId: adminId || "system",
  adminName: adminId || "system",
  ipAddress:
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "unknown",
});

export const economicArchetypesAdminRouter = createTRPCRouter({
  /**
   * Create new archetype (admin only)
   */
  createArchetype: adminProcedure.input(archetypeInputSchema).mutation(async ({ ctx, input }) => {
    try {
      const archetype = await ctx.db.economicArchetype.create({
        data: {
          key: input.key,
          name: input.name,
          description: input.description,
          region: input.region,
          era: input.era,
          characteristics: JSON.stringify(input.characteristics),
          economicComponents: JSON.stringify(input.economicComponents),
          governmentComponents: JSON.stringify(input.governmentComponents),
          taxProfile: JSON.stringify(input.taxProfile),
          sectorFocus: JSON.stringify(input.sectorFocus),
          employmentProfile: JSON.stringify(input.employmentProfile),
          growthMetrics: JSON.stringify(input.growthMetrics),
          strengths: JSON.stringify(input.strengths),
          challenges: JSON.stringify(input.challenges),
          culturalFactors: JSON.stringify(input.culturalFactors),
          modernExamples: JSON.stringify(input.modernExamples),
          recommendations: JSON.stringify(input.recommendations),
          implementationComplexity: input.implementationComplexity,
          historicalContext: input.historicalContext,
          isCustom: true,
          createdBy: ctx.auth?.userId || "system",
        },
      });

      // Audit log
      await logAdminAction(ctx.db, {
        ...archetypeAudit(ctx.headers, archetype, ctx.user?.id),
        action: "ARCHETYPE_CREATED",
        changes: {
          era: archetype.era,
          region: archetype.region,
          key: archetype.key,
        },
      });

      return { success: true, archetype: parseArchetypeJSON(archetype) };
    } catch (error) {
      console.error("Error creating archetype:", error);
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to create archetype",
      });
    }
  }),

  /**
   * Update existing archetype (admin only)
   */
  updateArchetype: adminProcedure
    .input(
      z.object({
        id: z.string(),
        ...archetypeInputSchema.shape,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...data } = input;

      try {
        const updated = await ctx.db.economicArchetype.update({
          where: { id },
          data: {
            key: data.key,
            name: data.name,
            description: data.description,
            region: data.region,
            era: data.era,
            characteristics: JSON.stringify(data.characteristics),
            economicComponents: JSON.stringify(data.economicComponents),
            governmentComponents: JSON.stringify(data.governmentComponents),
            taxProfile: JSON.stringify(data.taxProfile),
            sectorFocus: JSON.stringify(data.sectorFocus),
            employmentProfile: JSON.stringify(data.employmentProfile),
            growthMetrics: JSON.stringify(data.growthMetrics),
            strengths: JSON.stringify(data.strengths),
            challenges: JSON.stringify(data.challenges),
            culturalFactors: JSON.stringify(data.culturalFactors),
            modernExamples: JSON.stringify(data.modernExamples),
            recommendations: JSON.stringify(data.recommendations),
            implementationComplexity: data.implementationComplexity,
            historicalContext: data.historicalContext,
            updatedAt: new Date(),
          },
        });

        // Audit log
        await logAdminAction(ctx.db, {
          ...archetypeAudit(ctx.headers, updated, ctx.auth?.userId),
          action: "ARCHETYPE_UPDATED",
          changes: {
            era: updated.era,
            region: updated.region,
            key: updated.key,
          },
        });

        return { success: true, archetype: parseArchetypeJSON(updated) };
      } catch (error) {
        console.error("Error updating archetype:", error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to update archetype",
        });
      }
    }),

  /**
   * Delete archetype (soft delete - sets isActive = false) (admin only)
   */
  deleteArchetype: adminProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        // Soft delete (set isActive = false)
        const archetype = await ctx.db.economicArchetype.update({
          where: { id: input.id },
          data: { isActive: false },
        });

        // Audit log
        await logAdminAction(ctx.db, {
          ...archetypeAudit(ctx.headers, archetype, ctx.auth?.userId),
          action: "ARCHETYPE_DELETED",
          changes: { deactivated: true },
        });

        return { success: true };
      } catch (error) {
        console.error("Error deleting archetype:", error);
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to delete archetype",
        });
      }
    }),
});
