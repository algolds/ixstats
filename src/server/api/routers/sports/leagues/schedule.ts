/**
 * Sports Leagues — Schedule, Matches & AI Commentary Router
 */

import * as z from "zod";
import {
  createTRPCRouter,
  publicProcedure,
  rateLimitedPublicProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { TRPCError } from "@trpc/server";
import { persistSeasonSchedule } from "~/lib/sports";
import { recalculateStandings } from "./helpers";
import { assertSportsEconomyOpen, TEAM_BADGE } from "~/server/api/routers/sports/_shared";
import { refundOpenPredictionsTx } from "~/server/api/routers/sports/escrow";
import { assertOwnsLeague, viewerCanManageLeague } from "~/server/api/routers/sports/league-access";

export const leaguesScheduleRouter = createTRPCRouter({
  getSchedule: publicProcedure
    .input(z.object({ seasonId: z.string() }))
    .query(async ({ ctx, input }) => {
      try {
        const season = await ctx.db.sportSeason.findUnique({
          where: { id: input.seasonId },
          include: { league: { select: { archetype: true } } },
        });

        if (!season) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Season not found" });
        }

        if (season.league.archetype === "circuit") {
          const races = await ctx.db.sportRace.findMany({
            where: { seasonId: input.seasonId },
            orderBy: { raceNumber: "asc" },
          });
          return { type: "circuit", races };
        }

        const matches = await ctx.db.sportMatch.findMany({
          where: { seasonId: input.seasonId },
          include: {
            homeTeam: TEAM_BADGE,
            awayTeam: TEAM_BADGE,
          },
          orderBy: [{ matchDay: "asc" }, { scheduledIxTime: "asc" }],
        });

        // Flag rivalry fixtures (one query, mapped in memory). Rivalries are
        // unordered team pairs, so key by sorted id pair.
        const teamIds = Array.from(new Set(matches.flatMap((m) => [m.homeTeamId, m.awayTeamId])));
        const rivalries =
          teamIds.length > 0
            ? await (ctx.db as any).sportRivalry.findMany({
                where: {
                  OR: [{ team1Id: { in: teamIds } }, { team2Id: { in: teamIds } }],
                },
                select: { team1Id: true, team2Id: true, intensity: true },
              })
            : [];
        const rivalryMap = new Map<string, number>();
        for (const r of rivalries as Array<{
          team1Id: string;
          team2Id: string;
          intensity: number;
        }>) {
          rivalryMap.set([r.team1Id, r.team2Id].sort().join("|"), r.intensity);
        }
        const withRivalry = matches.map((m) => {
          const intensity = rivalryMap.get([m.homeTeamId, m.awayTeamId].sort().join("|")) ?? 0;
          return { ...m, isRivalry: intensity > 0, rivalryIntensity: intensity };
        });

        return { type: "fixture", matches: withRivalry };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to fetch schedule",
        });
      }
    }),

  resetSeason: rateLimitedMutationProcedure
    .input(z.object({ seasonId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const season = await ctx.db.sportSeason.findUnique({
          where: { id: input.seasonId },
          include: { league: true },
        });
        if (!season) throw new TRPCError({ code: "NOT_FOUND", message: "Season not found" });
        assertOwnsLeague(ctx, season.league);

        await assertSportsEconomyOpen(ctx.db);
        await ctx.db.$transaction(async (tx) => {
          // Deleting the matches takes their predictions with them: refund the open stakes first
          await refundOpenPredictionsTx(tx, { seasonId: input.seasonId });
          await tx.sportMatch.deleteMany({ where: { seasonId: input.seasonId } });
        });
        await ctx.db.sportStanding.deleteMany({ where: { seasonId: input.seasonId } });
        await ctx.db.sportBracket.deleteMany({ where: { seasonId: input.seasonId } });
        await ctx.db.sportRace.deleteMany({ where: { seasonId: input.seasonId } });

        await ctx.db.sportSeason.update({
          where: { id: input.seasonId },
          data: { status: "upcoming", activeStage: 1, championTeamId: null },
        });

        return { success: true };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Failed to reset season" });
      }
    }),

  overrideMatchResult: rateLimitedMutationProcedure
    .input(
      z.object({
        matchId: z.string(),
        homeScore: z.number().int().min(0),
        awayScore: z.number().int().min(0),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const match = await ctx.db.sportMatch.findUnique({
          where: { id: input.matchId },
          include: { season: { include: { league: true } } },
        });
        if (!match) throw new TRPCError({ code: "NOT_FOUND", message: "Match not found" });
        assertOwnsLeague(ctx, match.season.league);

        // A result typed in by hand settles no bets: whoever sets it could have a friend staking on it
        const updatedMatch = await ctx.db.$transaction(async (tx) => {
          await refundOpenPredictionsTx(tx, { matchId: input.matchId });
          return tx.sportMatch.update({
            where: { id: input.matchId },
            data: {
              homeScore: input.homeScore,
              awayScore: input.awayScore,
              status: "completed",
              resolvedIxTime: Date.now(),
            },
          });
        });

        await recalculateStandings(ctx.db, match.seasonId);

        return updatedMatch;
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to override match result",
        });
      }
    }),

  regenerateSchedule: rateLimitedMutationProcedure
    .input(z.object({ seasonId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const season = await ctx.db.sportSeason.findUnique({
          where: { id: input.seasonId },
          include: {
            league: {
              include: { teams: true },
            },
          },
        });
        if (!season) throw new TRPCError({ code: "NOT_FOUND", message: "Season not found" });
        assertOwnsLeague(ctx, season.league);

        const completedMatch = await ctx.db.sportMatch.findFirst({
          where: { seasonId: input.seasonId, status: "completed" },
        });
        if (completedMatch) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Cannot regenerate schedule once games have been played",
          });
        }

        await assertSportsEconomyOpen(ctx.db);
        await ctx.db.$transaction(async (tx) => {
          // Deleting the matches takes their predictions with them: refund the open stakes first
          await refundOpenPredictionsTx(tx, { seasonId: input.seasonId });
          await tx.sportMatch.deleteMany({ where: { seasonId: input.seasonId } });
        });
        await ctx.db.sportRace.deleteMany({ where: { seasonId: input.seasonId } });
        await ctx.db.sportBracket.deleteMany({ where: { seasonId: input.seasonId } });

        await persistSeasonSchedule(ctx.db, {
          seasonId: season.id,
          startIxTime: Date.now(),
          league: season.league,
          teams: season.league.teams,
        });

        return { success: true };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to regenerate schedule",
        });
      }
    }),

  generateMatchCommentary: rateLimitedPublicProcedure
    .input(
      z.object({
        matchId: z.string(),
        force: z.boolean().optional(),
        config: z
          .object({
            provider: z.string().max(200).optional(),
            apiKey: z.string().max(500).optional(),
            apiUrl: z.string().max(2_048).optional(),
            modelName: z.string().max(200).optional(),
            temperature: z.number().optional(),
            reasoning: z.boolean().optional(),
          })
          .optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const match = await ctx.db.sportMatch.findUnique({
          where: { id: input.matchId },
          include: {
            season: {
              include: {
                league: { select: { sportPreset: true, createdByUserId: true } },
              },
            },
          },
        });

        if (!match) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Match not found" });
        }

        const stats = (match.matchStats as Record<string, any>) ?? {};
        const events = stats.trace ?? [];

        if (events.length === 0) {
          return { commentary: [] };
        }

        // Cache-first: commentary is deterministic per match, so serve the stored
        // copy for free unless the league's manager forces a regenerate. This makes
        // reloads instant and bounds LLM cost to one call per match.
        const cached = stats.commentary as string[] | undefined;
        if (cached && cached.length > 0) {
          if (!input.force) return { commentary: cached };
          if (!viewerCanManageLeague(ctx, match.season.league)) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "Only the league's manager can regenerate commentary",
            });
          }
        }

        // Generating fresh commentary hits a paid LLM — gate it behind auth so
        // anonymous traffic can only read the cache, never trigger new calls.
        if (!ctx.auth?.userId) {
          return { commentary: cached ?? [] };
        }

        const { narrateEvents, generateAudioBroadcast } =
          await import("~/lib/sports/commentary/narrator");
        const commentary = await narrateEvents(events, {
          sport: match.season.league.sportPreset,
          // The result is stored for every reader, so only the league's manager picks the model that writes it
          config: viewerCanManageLeague(ctx, match.season.league) ? input.config : undefined,
        });

        const broadcastAudio = await generateAudioBroadcast(commentary);

        // Save back to database
        const updatedStats = {
          ...stats,
          commentary,
          ...(broadcastAudio && { broadcastAudio }),
        };

        await ctx.db.sportMatch.update({
          where: { id: input.matchId },
          data: {
            matchStats: updatedStats,
          },
        });

        return { commentary };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: error instanceof Error ? error.message : "Failed to generate match commentary",
        });
      }
    }),
});
