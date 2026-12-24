/**
 * National Issues API Router
 *
 * Manages the National Issues Engine - dynamic decision/event generation system.
 * Provides endpoints for:
 * - Player issue inbox, response, and history
 * - Admin template CRUD, preview, and diagnostics
 */

import * as z from "zod";
import { createTRPCRouter, adminProcedure } from "~/server/api/trpc";
import { NationalIssuesEngine } from "~/lib/national-issues";
import {
  getNationalIssuesConfig,
  saveNationalIssuesConfig,
  completeNationalIssuesConfig,
} from "~/lib/national-issues";

const ConfigUpdateSchema = z.object({
  maxIssuesPerSession: z.number().int().min(1).max(10),
  maxIssuesPerWeek: z.number().int().min(1).max(50),
  spawnMode: z.enum(["probability", "deterministic", "off"]).optional(),
});

export const nationalIssuesEngineRouter = createTRPCRouter({
  /**
   * Get the national issues engine configuration limits.
   */
  getEngineConfig: adminProcedure.query(async () => {
    return getNationalIssuesConfig();
  }),

  /**
   * Update the national issues engine configuration limits.
   */
  updateEngineConfig: adminProcedure.input(ConfigUpdateSchema).mutation(async ({ input }) => {
    saveNationalIssuesConfig(completeNationalIssuesConfig(input));
    return { success: true };
  }),

  /**
   * Get generation statistics.
   */
  getGenerationStats: adminProcedure
    .input(z.object({ days: z.number().int().min(1).max(90).default(7) }))
    .query(async ({ ctx, input }) => {
      const since = new Date();
      since.setDate(since.getDate() - input.days);

      const logs = await ctx.db.issueGenerationLog.findMany({
        where: { createdAt: { gte: since } },
        orderBy: { createdAt: "desc" },
        take: 200,
      });

      const totalIssuesGenerated = logs.reduce((sum, l) => sum + l.issuesGenerated, 0);
      const totalEvaluations = logs.length;
      const avgExecutionTime =
        logs.length > 0
          ? Math.round(logs.reduce((sum, l) => sum + l.executionTimeMs, 0) / logs.length)
          : 0;

      // Template usage stats
      const templateStats = await ctx.db.nationalIssue.groupBy({
        by: ["templateId"],
        _count: { id: true },
        where: { createdAt: { gte: since } },
        orderBy: { _count: { id: "desc" } },
        take: 20,
      });

      // Domain distribution
      const domainStats = await ctx.db.nationalIssue.groupBy({
        by: ["domain"],
        _count: { id: true },
        where: { createdAt: { gte: since } },
      });

      // Status distribution
      const statusStats = await ctx.db.nationalIssue.groupBy({
        by: ["status"],
        _count: { id: true },
        where: { createdAt: { gte: since } },
      });

      return {
        period: `${input.days} days`,
        totalEvaluations,
        totalIssuesGenerated,
        avgExecutionTime,
        templateStats,
        domainStats,
        statusStats,
        recentLogs: logs.slice(0, 20),
      };
    }),

  /**
   * Manually trigger evaluation for a country.
   */
  triggerEvaluation: adminProcedure
    .input(
      z.object({
        countryId: z.string(),
        maxIssues: z.number().int().min(1).max(10).optional(),
        domain: z.string().optional(),
        bypassLimits: z.boolean().default(false),
      })
    )
    .mutation(async ({ ctx, input }) => {
      return NationalIssuesEngine.evaluateCountry(input.countryId, ctx.db as any, {
        maxIssues: input.maxIssues,
        forceDomain: input.domain,
        bypassLimits: input.bypassLimits,
      });
    }),

  /**
   * Get all active and recent issues in the world for auditing.
   */
  getActiveIssues: adminProcedure
    .input(
      z.object({
        status: z.string().optional(),
        countryId: z.string().optional(),
        limit: z.number().min(1).max(100).default(20),
        cursor: z.string().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const where: any = {};
      if (input.status && input.status !== "all") where.status = input.status;
      if (input.countryId && input.countryId !== "all") where.countryId = input.countryId;
      if (input.cursor) where.id = { lt: input.cursor };

      const issues = await ctx.db.nationalIssue.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: input.limit + 1,
        include: {
          country: {
            select: { id: true, name: true },
          },
        },
      });

      let nextCursor: string | undefined;
      if (issues.length > input.limit) {
        const nextItem = issues.pop();
        nextCursor = nextItem?.id;
      }

      return { issues, nextCursor };
    }),
});
