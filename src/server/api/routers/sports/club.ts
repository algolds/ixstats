/**
 * MyLeague — Sports Club Router
 *
 * tRPC router for MyClub operations: tactics, sponsors, training, lineup,
 * stadium upgrades, ticket prices, live matches, and club overviews.
 */

import * as z from "zod";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  createTRPCRouter,
  protectedProcedure,
  publicProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { TRPCError } from "@trpc/server";
import { teamWageBill } from "~/lib/sports";
import { MAX_TICKET_PRICE } from "~/lib/sports/match-revenue";
import { createStorytellerEffect } from "~/lib/economy/storyteller-effects";
import type { LiveTraceEvent } from "~/lib/sports/live-match";
import {
  assertSportsEconomyOpen,
  requireOwnedTeam,
  sportsRequestId,
} from "~/server/api/routers/sports/_shared";
import { chargeSportsFeeTx } from "~/server/api/routers/sports/fees";

const TEAM_OVERVIEW_INCLUDE = {
  players: { where: { isActive: true }, orderBy: { position: "asc" } },
  coaches: { where: { isActive: true } },
  league: { select: { id: true, name: true, sportPreset: true, archetype: true } },
} satisfies Prisma.SportTeamInclude;

type TeamWithOverview = Prisma.SportTeamGetPayload<{ include: typeof TEAM_OVERVIEW_INCLUDE }>;

/** Season context, standings, fixtures and records shared by the owner and public team overviews. */
async function buildTeamOverview(
  db: Pick<PrismaClient, "sportSeason" | "sportStanding" | "sportMatch" | "sportTeamSeason">,
  team: TeamWithOverview
) {
  const activeSeason = await db.sportSeason.findFirst({
    where: { leagueId: team.leagueId, status: "in_progress" },
    select: { id: true, seasonNumber: true, status: true },
  });

  let currentStandings = null;
  let upcomingMatches: Array<{
    id: string;
    matchDay: number;
    status: string;
    homeTeamId: string;
    awayTeamId: string;
    homeTeam: { id: string; name: string };
    awayTeam: { id: string; name: string };
  }> = [];

  if (activeSeason) {
    currentStandings = await db.sportStanding.findUnique({
      where: { seasonId_teamId: { seasonId: activeSeason.id, teamId: team.id } },
    });

    upcomingMatches = await db.sportMatch.findMany({
      where: {
        seasonId: activeSeason.id,
        status: "scheduled",
        OR: [{ homeTeamId: team.id }, { awayTeamId: team.id }],
      },
      include: {
        homeTeam: { select: { id: true, name: true, shortName: true } },
        awayTeam: { select: { id: true, name: true, shortName: true } },
      },
      orderBy: { matchDay: "asc" },
      take: 5,
    });
  }

  const seasonsCount = await db.sportTeamSeason.count({
    where: { teamId: team.id },
  });

  const championships = await db.sportSeason.count({
    where: { championTeamId: team.id, status: "completed" },
  });

  return {
    team,
    activeSeason,
    currentStandings,
    upcomingMatches,
    seasonsCount,
    championships,
    wageBill: teamWageBill(
      team.players as unknown as Array<{
        isActive?: boolean;
        ratings: Record<string, unknown> | null;
      }>
    ),
  };
}

export const sportsClubRouter = createTRPCRouter({
  upgradeStadium: rateLimitedMutationProcedure
    .input(z.object({ teamId: z.string(), requestId: sportsRequestId }))
    .mutation(async ({ ctx, input }) => {
      try {
        await requireOwnedTeam(ctx.db, input.teamId, ctx.user.id, "manage");
        await assertSportsEconomyOpen(ctx.db);
        return await ctx.db.$transaction(async (tx) => {
          const charge = await chargeSportsFeeTx(tx, {
            userId: ctx.user.id,
            amount: 1000,
            type: "STADIUM_UPGRADE",
            source: `STADIUM_UPGRADE:${input.teamId}`,
            action: "stadium",
            requestId: input.requestId,
            failure: "Insufficient balance to upgrade stadium",
          });
          if (charge.alreadyApplied) {
            return tx.sportTeam.findUniqueOrThrow({ where: { id: input.teamId } });
          }
          return tx.sportTeam.update({
            where: { id: input.teamId },
            data: { stadiumCapacity: { increment: 1000 } },
          });
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to upgrade stadium",
        });
      }
    }),

  setTicketPrice: rateLimitedMutationProcedure
    .input(z.object({ teamId: z.string(), price: z.number().min(1).max(MAX_TICKET_PRICE) }))
    .mutation(async ({ ctx, input }) => {
      try {
        await requireOwnedTeam(ctx.db, input.teamId, ctx.user.id, "manage");
        return ctx.db.sportTeam.update({
          where: { id: input.teamId },
          data: { ticketPrice: input.price },
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to set ticket price",
        });
      }
    }),

  setClubNotifications: rateLimitedMutationProcedure
    .input(z.object({ teamId: z.string(), enabled: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const team = await ctx.db.sportTeam.findUnique({
        where: { id: input.teamId },
        select: { ownerUserId: true },
      });
      if (!team) throw new TRPCError({ code: "NOT_FOUND", message: "Team not found" });
      if (team.ownerUserId !== ctx.user.id) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You do not manage this team" });
      }
      return ctx.db.sportTeam.update({
        where: { id: input.teamId },
        data: { notifyResults: input.enabled },
        select: { id: true, notifyResults: true },
      });
    }),

  invokePatronSaint: rateLimitedMutationProcedure
    .input(
      z.object({ teamId: z.string(), saintName: z.string().max(200), requestId: sportsRequestId })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const team = await requireOwnedTeam(ctx.db, input.teamId, ctx.user.id, "manage");
        await assertSportsEconomyOpen(ctx.db);
        await ctx.db.$transaction(async (tx) => {
          const charge = await chargeSportsFeeTx(tx, {
            userId: ctx.user.id,
            amount: 100,
            type: "CHARTER_FEE",
            source: `SAINT_INVOCATION:${input.teamId}:${input.saintName}`,
            action: "saint",
            requestId: input.requestId,
            failure: "Insufficient balance to invoke patron saint",
          });
          if (charge.alreadyApplied) return;

          await tx.sportTeam.update({
            where: { id: input.teamId },
            data: { patronSaint: input.saintName },
          });

          if (team.nationId) {
            await createStorytellerEffect(tx, {
              countryId: team.nationId,
              inputType: "sports_saint_blessing",
              value: 5.0,
              description: `The home crowd echoes the Invocation of ${input.saintName}. Blessings descend upon the pitch!`,
              duration: 1,
            });
          }
        });

        return { success: true };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to invoke patron saint",
        });
      }
    }),

  updateTeamTactics: rateLimitedMutationProcedure
    .input(
      z.object({
        teamId: z.string(),
        tacticalIntent: z.string().max(200),
        attackFocus: z.number().min(0).max(100).optional(),
        teamIntensity: z.number().min(0).max(100).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const team = await requireOwnedTeam(ctx.db, input.teamId, ctx.user.id, "own");

        const lineup = (team.lineup as Record<string, unknown> | null) ?? {};
        const updatedLineup = {
          ...lineup,
          attackFocus:
            input.attackFocus !== undefined
              ? input.attackFocus
              : ((lineup.attackFocus as number) ?? 50),
          teamIntensity:
            input.teamIntensity !== undefined
              ? input.teamIntensity
              : ((lineup.teamIntensity as number) ?? 50),
        };

        return ctx.db.sportTeam.update({
          where: { id: input.teamId },
          data: {
            tacticalIntent: input.tacticalIntent,
            lineup: updatedLineup,
          },
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Failed to update tactics" });
      }
    }),

  selectSponsor: rateLimitedMutationProcedure
    .input(z.object({ teamId: z.string(), sponsorType: z.string().max(200) }))
    .mutation(async ({ ctx, input }) => {
      try {
        await requireOwnedTeam(ctx.db, input.teamId, ctx.user.id, "own");

        const sponsors: Record<string, { name: string; baseFee: number; winBonus: number }> = {
          conservative: { name: "SafeState Insurance", baseFee: 100, winBonus: 0 },
          aggressive: { name: "Apex Energy Drink", baseFee: 10, winBonus: 25 },
          corporate: { name: "Globex Logistics", baseFee: 50, winBonus: 10 },
        };
        const sponsorData = sponsors[input.sponsorType];
        if (!sponsorData) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid sponsor type" });
        }

        return ctx.db.sportTeam.update({
          where: { id: input.teamId },
          data: { sponsor: sponsorData },
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to select sponsor",
        });
      }
    }),

  trainPlayer: rateLimitedMutationProcedure
    .input(
      z.object({
        playerId: z.string(),
        attributeFocus: z.string().max(200),
        requestId: sportsRequestId,
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const owned = await ctx.db.sportPlayer.findUnique({
          where: { id: input.playerId },
          include: { team: true },
        });
        if (!owned) throw new TRPCError({ code: "NOT_FOUND", message: "Player not found" });
        if (!owned.team || owned.team.ownerUserId !== ctx.user.id) {
          throw new TRPCError({ code: "FORBIDDEN", message: "You do not own this team" });
        }

        await assertSportsEconomyOpen(ctx.db);
        return await ctx.db.$transaction(async (tx) => {
          // Lock the player before the wallet (the transfer market's order) and read it under the
          // lock: two trainings can't overwrite each other's ratings, and a sale meanwhile stops this
          await tx.$queryRaw`SELECT id FROM "sport_players" WHERE id = ${input.playerId} FOR UPDATE`;
          const { team, ...player } = await tx.sportPlayer.findUniqueOrThrow({
            where: { id: input.playerId },
            include: { team: { select: { ownerUserId: true } } },
          });
          if (team.ownerUserId !== ctx.user.id) {
            throw new TRPCError({ code: "FORBIDDEN", message: "You do not own this team" });
          }

          const charge = await chargeSportsFeeTx(tx, {
            userId: ctx.user.id,
            amount: 25,
            type: "TRAINING_FEE",
            source: `PLAYER:${input.playerId}`,
            action: "train-player",
            requestId: input.requestId,
            failure: "Insufficient balance to train player",
          });
          if (charge.alreadyApplied) return player;

          const ratings = (player.ratings as Record<string, number> | null) ?? {};
          const current = ratings[input.attributeFocus] ?? 50;
          const gain = Math.random() < 0.4 ? Math.floor(Math.random() * 3) + 1 : 1;
          const newVal = Math.min(99, current + gain);

          return tx.sportPlayer.update({
            where: { id: input.playerId },
            data: { ratings: { ...ratings, [input.attributeFocus]: newVal } },
          });
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Training failed" });
      }
    }),

  teamTraining: rateLimitedMutationProcedure
    .input(z.object({ teamId: z.string(), requestId: sportsRequestId }))
    .mutation(async ({ ctx, input }) => {
      try {
        await requireOwnedTeam(ctx.db, input.teamId, ctx.user.id, "own");

        await assertSportsEconomyOpen(ctx.db);
        return await ctx.db.$transaction(async (tx) => {
          // Lock the players (in id order, so two of these can't deadlock) before the wallet, and
          // read their ratings under the locks, so a training alongside can't overwrite them
          await tx.$queryRaw`SELECT id FROM "sport_players" WHERE "teamId" = ${input.teamId} AND "isActive" = true ORDER BY id FOR UPDATE`;
          const players = await tx.sportPlayer.findMany({
            where: { teamId: input.teamId, isActive: true },
          });

          const charge = await chargeSportsFeeTx(tx, {
            userId: ctx.user.id,
            amount: 100,
            type: "TEAM_TRAINING",
            source: `TEAM:${input.teamId}`,
            action: "train-team",
            requestId: input.requestId,
            failure: "Insufficient balance to train team",
          });
          if (charge.alreadyApplied) return { trained: players.length };

          for (const player of players) {
            const ratings = (player.ratings as Record<string, number> | null) ?? {};
            const keys = Object.keys(ratings).filter((k) => k !== "overall");
            if (keys.length === 0) continue;
            const attr = keys[Math.floor(Math.random() * keys.length)];
            if (!attr) continue;
            const gain = Math.random() < 0.3 ? 1 : 0;
            if (gain > 0) {
              await tx.sportPlayer.update({
                where: { id: player.id },
                data: {
                  ratings: { ...ratings, [attr]: Math.min(99, (ratings[attr] ?? 50) + gain) },
                },
              });
            }
          }

          return { trained: players.length };
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Team training failed" });
      }
    }),

  setLineup: rateLimitedMutationProcedure
    .input(
      z.object({
        teamId: z.string(),
        starters: z.array(z.string().max(200)).max(500),
        captainId: z.string().optional(),
        formation: z.string().max(200).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        await requireOwnedTeam(ctx.db, input.teamId, ctx.user.id, "own");
        const lineup = {
          starters: input.starters,
          captainId: input.captainId ?? null,
          formation: input.formation ?? "4-4-2",
        };
        return ctx.db.sportTeam.update({
          where: { id: input.teamId },
          data: { lineup },
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Failed to set lineup" });
      }
    }),

  getLiveActivities: protectedProcedure.query(async ({ ctx }) => {
    const LIVE_WINDOW_MS = 10 * 60 * 1000;
    const now = Date.now();

    const myTeams = await ctx.db.sportTeam.findMany({
      where: { ownerUserId: ctx.user.id },
      select: { id: true },
    });
    if (myTeams.length === 0) return [];
    const teamIds = myTeams.map((t) => t.id);

    const matches = await ctx.db.sportMatch.findMany({
      where: {
        status: "completed",
        resolvedIxTime: { gte: now - LIVE_WINDOW_MS, lte: now },
        OR: [{ homeTeamId: { in: teamIds } }, { awayTeamId: { in: teamIds } }],
      },
      include: {
        homeTeam: { select: { name: true, shortName: true, color: true } },
        awayTeam: { select: { name: true, shortName: true, color: true } },
        season: { select: { league: { select: { name: true, sportPreset: true } } } },
      },
      orderBy: { resolvedIxTime: "desc" },
      // The Halo shows only the most recent live match
      take: 1,
    });

    return matches.map((m) => ({
      matchId: m.id,
      leagueName: m.season.league.name,
      sportPreset: m.season.league.sportPreset,
      resolvedIxTime: m.resolvedIxTime!,
      windowMs: LIVE_WINDOW_MS,
      homeTeamId: m.homeTeamId,
      awayTeamId: m.awayTeamId,
      homeTeam: m.homeTeam,
      awayTeam: m.awayTeam,
      finalHomeScore: m.homeScore ?? 0,
      finalAwayScore: m.awayScore ?? 0,
      trace: ((m.matchStats as Record<string, unknown> | null)?.trace ?? []) as LiveTraceEvent[],
    }));
  }),

  getClubResultsOverview: publicProcedure
    .input(z.object({ teamId: z.string() }))
    .query(async ({ ctx, input }) => {
      const recentMatches = await ctx.db.sportMatch.findMany({
        where: {
          status: "completed",
          OR: [{ homeTeamId: input.teamId }, { awayTeamId: input.teamId }],
        },
        include: {
          homeTeam: {
            select: { id: true, name: true, shortName: true, color: true, logo: true, city: true },
          },
          awayTeam: {
            select: { id: true, name: true, shortName: true, color: true, logo: true, city: true },
          },
          season: { select: { id: true, league: { select: { name: true } } } },
        },
        orderBy: [{ resolvedIxTime: "desc" }, { matchDay: "desc" }],
        take: 5,
      });

      const recent = recentMatches.map((m) => {
        const isHome = m.homeTeamId === input.teamId;
        const opp = isHome ? m.awayTeam : m.homeTeam;
        const teamScore = (isHome ? m.homeScore : m.awayScore) ?? 0;
        const oppScore = (isHome ? m.awayScore : m.homeScore) ?? 0;
        return {
          id: m.id,
          resolvedIxTime: m.resolvedIxTime,
          isHome,
          opponent: { name: opp.name, shortName: opp.shortName, color: opp.color, logo: opp.logo },
          teamScore,
          oppScore,
          result: teamScore > oppScore ? "W" : teamScore < oppScore ? "L" : "D",
          leagueName: m.season.league.name,
        };
      });

      const latest = recentMatches[0];
      let lastMatch = null;
      let comparison = null;
      if (latest) {
        lastMatch = {
          home: {
            name: latest.homeTeam.name,
            city: latest.homeTeam.city,
            color: latest.homeTeam.color,
            logo: latest.homeTeam.logo,
          },
          away: {
            name: latest.awayTeam.name,
            city: latest.awayTeam.city,
            color: latest.awayTeam.color,
            logo: latest.awayTeam.logo,
          },
          homeScore: latest.homeScore ?? 0,
          awayScore: latest.awayScore ?? 0,
          leagueName: latest.season.league.name,
          resolvedIxTime: latest.resolvedIxTime,
        };

        const standings = await ctx.db.sportStanding.findMany({
          where: {
            seasonId: latest.season.id,
            teamId: { in: [latest.homeTeamId, latest.awayTeamId] },
          },
          select: { teamId: true, wins: true, losses: true, points: true },
        });
        const stat = (id: string) =>
          standings.find((s) => s.teamId === id) ?? { wins: 0, losses: 0, points: 0 };
        comparison = {
          home: stat(latest.homeTeamId),
          away: stat(latest.awayTeamId),
        };
      }

      return { lastMatch, comparison, recent };
    }),

  getMyClubs: protectedProcedure.query(async ({ ctx }) => {
    try {
      const teams = await ctx.db.sportTeam.findMany({
        where: { ownerUserId: ctx.user.id },
        include: {
          league: {
            select: { id: true, name: true, sportPreset: true, archetype: true, status: true },
          },
        },
        orderBy: { name: "asc" },
      });

      if (teams.length === 0) return [];

      const leagueIds = Array.from(new Set(teams.map((t) => t.leagueId)));
      const teamIds = teams.map((t) => t.id);

      const activeSeasons = await ctx.db.sportSeason.findMany({
        where: { leagueId: { in: leagueIds }, status: "in_progress" },
        select: { id: true, leagueId: true, seasonNumber: true },
      });
      const activeSeasonMap = new Map(activeSeasons.map((s) => [s.leagueId, s]));

      const champCounts = await ctx.db.sportSeason.groupBy({
        by: ["championTeamId"],
        where: { championTeamId: { in: teamIds }, status: "completed" },
        _count: { championTeamId: true },
      });
      const champCountMap = new Map(
        champCounts.map((c) => [c.championTeamId!, c._count.championTeamId])
      );

      const activeSeasonIds = activeSeasons.map((s) => s.id);
      const standings =
        activeSeasonIds.length > 0
          ? await ctx.db.sportStanding.findMany({
              where: { seasonId: { in: activeSeasonIds } },
              orderBy: [{ points: "desc" }, { pointsFor: "desc" }, { pointsAgainst: "asc" }],
              select: {
                teamId: true,
                wins: true,
                losses: true,
                draws: true,
                points: true,
                rank: true,
                id: true,
                seasonId: true,
              },
            })
          : [];

      const standingsBySeason = new Map<string, typeof standings>();
      for (const s of standings) {
        const list = standingsBySeason.get(s.seasonId) ?? [];
        list.push(s);
        standingsBySeason.set(s.seasonId, list);
      }

      const recentMatches = await ctx.db.sportMatch.findMany({
        where: {
          status: "completed",
          OR: [{ homeTeamId: { in: teamIds } }, { awayTeamId: { in: teamIds } }],
        },
        select: {
          homeTeamId: true,
          awayTeamId: true,
          homeScore: true,
          awayScore: true,
        },
        orderBy: { resolvedIxTime: "desc" },
        take: teamIds.length * 10 + 20,
      });
      const teamIdSet = new Set(teamIds);
      const formByTeam = new Map<string, string[]>();
      for (const m of recentMatches) {
        for (const teamId of [m.homeTeamId, m.awayTeamId]) {
          if (!teamIdSet.has(teamId)) continue;
          const list = formByTeam.get(teamId) ?? [];
          if (list.length >= 5) continue;
          const isHome = m.homeTeamId === teamId;
          const gf = (isHome ? m.homeScore : m.awayScore) ?? 0;
          const ga = (isHome ? m.awayScore : m.homeScore) ?? 0;
          list.push(gf > ga ? "W" : gf < ga ? "L" : "D");
          formByTeam.set(teamId, list);
        }
      }

      return teams.map((t) => {
        const activeSeason = activeSeasonMap.get(t.leagueId) ?? null;
        let currentStandings = null;

        if (activeSeason) {
          const seasonStandings = standingsBySeason.get(activeSeason.id) ?? [];
          const index = seasonStandings.findIndex((s) => s.teamId === t.id);
          if (index !== -1) {
            const standing = seasonStandings[index]!;
            currentStandings = {
              ...standing,
              position: index + 1,
              rank: standing.rank ?? index + 1,
            };
          }
        }

        const championships = champCountMap.get(t.id) ?? 0;

        return {
          ...t,
          activeSeason: activeSeason
            ? { id: activeSeason.id, seasonNumber: activeSeason.seasonNumber }
            : null,
          currentStandings,
          championships,
          form: formByTeam.get(t.id) ?? [],
        };
      });
    } catch {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to fetch my clubs",
      });
    }
  }),

  getTeamOverview: publicProcedure
    .input(z.object({ teamId: z.string() }))
    .query(async ({ ctx, input }) => {
      try {
        const team = await ctx.db.sportTeam.findUnique({
          where: { id: input.teamId },
          include: TEAM_OVERVIEW_INCLUDE,
        });

        if (!team) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Team not found" });
        }

        return buildTeamOverview(ctx.db, team);
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to fetch team overview",
        });
      }
    }),
});
