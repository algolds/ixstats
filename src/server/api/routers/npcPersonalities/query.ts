/** NPC personality reads: every archetype, with filters. */

import * as z from "zod";
import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { archetypeEnum, parsePersonalityJSON } from "./shared";

export const npcPersonalitiesQueryRouter = createTRPCRouter({
  /**
   * Get all NPC personalities with optional filters
   */
  getAllPersonalities: publicProcedure
    .input(
      z.object({
        archetype: archetypeEnum.optional(),
        isActive: z.boolean().optional(),
        orderBy: z.enum(["usageCount", "name", "archetype"]).default("usageCount"),
      })
    )
    .query(async ({ ctx, input }) => {
      const personalities = await ctx.db.nPCPersonality.findMany({
        where: {
          ...(input.archetype && { archetype: input.archetype }),
          ...(input.isActive !== undefined && { isActive: input.isActive }),
        },
        orderBy:
          input.orderBy === "usageCount" ? { usageCount: "desc" } : { [input.orderBy]: "asc" },
      });

      return personalities.map(parsePersonalityJSON);
    }),
});
