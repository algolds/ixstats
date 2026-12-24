/**
 * Sports Leagues — CRUD & Entities Router
 */

import * as z from "zod";
import { imageUrlSchema } from "~/server/shared/image-url-schema";
import { iiwikiFeatureMiddleware } from "~/server/api/trpc/middleware";
import {
  createTRPCRouter,
  publicProcedure,
  rateLimitedPublicProcedure,
  readOnlyProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { TRPCError } from "@trpc/server";
import {
  getPreset,
  generateTeamRoster,
  generateCoach,
  teamIndexHash,
  type SportPresetKey,
} from "~/lib/sports";
import { lockWallet } from "~/lib/vault/exchange-service";
import { extractLeagueTeams, storableLeagueTeams, toWikiSlug } from "~/lib/sports/league-wiki";
import { wikiSourceSchema } from "~/lib/wiki-os/wiki-source-availability";
import { getArticleWikitextShadow } from "~/lib/wiki-os/adapters/mediawiki/article-store";
import { assertTitleVisible } from "~/lib/wiki-os/permissions";
import { isSystemOwner } from "~/lib/auth";
import {
  assertCanManageLeague,
  assertOwnsLeague,
  viewerCanManageLeague,
} from "~/server/api/routers/sports/league-access";
import {
  assertSportsEconomyOpen,
  MAX_LEAGUE_TEAMS,
  sportsRequestId,
} from "~/server/api/routers/sports/_shared";
import { chargeSportsFeeTx } from "~/server/api/routers/sports/fees";
import { refundOpenPredictionsTx, refundTransferBidTx } from "~/server/api/routers/sports/escrow";
import { publishLeagueStandings } from "~/server/orchestration/league-wiki-export";

/** A 64-club charter writes about 200 rows in its transaction. */
const CHARTER_TRANSACTION = { timeout: 30_000, maxWait: 10_000 };

export const leaguesCrudRouter = createTRPCRouter({
  getLeagues: rateLimitedPublicProcedure
    .input(
      z.object({
        sport: z.string().optional(),
        archetype: z.string().optional(),
        isCanonical: z.boolean().optional(),
        status: z.string().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      try {
        const leagues = await ctx.db.sportLeague.findMany({
          where: {
            ...(input.sport && { sportPreset: input.sport }),
            ...(input.archetype && { archetype: input.archetype }),
            ...(input.isCanonical !== undefined && { isCanonical: input.isCanonical }),
            ...(input.status && { status: input.status }),
          },
          include: {
            _count: { select: { teams: true, seasons: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 200,
        });

        return leagues.map((l) => ({
          ...l,
          teamCount: l._count.teams,
          seasonCount: l._count.seasons,
        }));
      } catch (_error) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to fetch leagues",
        });
      }
    }),

  getDraftPicks: publicProcedure
    .input(z.object({ seasonId: z.string() }))
    .query(async ({ ctx, input }) => {
      try {
        return await ctx.db.sportDraftPick.findMany({
          where: { seasonId: input.seasonId },
          orderBy: [{ round: "asc" }, { pickNumber: "asc" }],
          include: {
            team: {
              select: {
                id: true,
                name: true,
                color: true,
              },
            },
            player: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                position: true,
                ratings: true,
              },
            },
          },
        });
      } catch (_error) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to fetch draft picks",
        });
      }
    }),

  getLeague: publicProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    try {
      const league = await ctx.db.sportLeague.findUnique({
        where: { id: input.id },
        include: {
          teams: { orderBy: { name: "asc" } },
          seasons: {
            include: {
              champion: { select: { id: true, name: true } },
              matches: {
                where: {
                  season: { status: "in_progress" },
                },
                select: { id: true, status: true },
              },
              races: {
                where: {
                  season: { status: "in_progress" },
                },
                select: { id: true, status: true },
              },
              _count: {
                select: {
                  draftPicks: true,
                },
              },
            },
            orderBy: { seasonNumber: "desc" },
          },
        },
      });

      if (!league) {
        throw new TRPCError({ code: "NOT_FOUND", message: "League not found" });
      }

      return { ...league, viewerCanManage: viewerCanManageLeague(ctx, league) };
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to fetch league",
      });
    }
  }),

  createLeague: rateLimitedMutationProcedure
    .input(
      z.object({
        name: z.string().min(1).max(200),
        sportPreset: z.string().max(200).min(1),
        teamCount: z.number().int().min(2).max(MAX_LEAGUE_TEAMS),
        nationAffiliation: z.string().max(200).nullable().optional(),
        settings: z.record(z.string(), z.unknown()),
        isCanonical: z.boolean().optional().default(false),
        /** The league's wiki article and source. */
        wikiSlug: z.string().max(500).nullable().optional(),
        wikiSource: wikiSourceSchema.nullable().optional(),
        /** Clubs imported from the wiki: one per `teamCount`, named and linked as given. */
        teams: z
          .array(
            z.object({
              name: z.string().min(1).max(200),
              wikiSlug: z.string().max(500).nullable(),
              wikiSource: wikiSourceSchema.nullable().optional(),
            })
          )
          .max(MAX_LEAGUE_TEAMS)
          .optional(),
        requestId: sportsRequestId,
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const preset = getPreset(input.sportPreset as SportPresetKey);
        if (!preset) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Unknown sport preset: ${input.sportPreset}`,
          });
        }
        if (input.teams && input.teams.length !== input.teamCount) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "The imported teams must match the number of teams",
          });
        }

        await assertSportsEconomyOpen(ctx.db);
        const archetype = preset.archetype;

        // Only system owners may mint a canonical (official/canon) league.
        // Non-owners requesting isCanonical:true silently get a non-canonical league.
        const canonical = input.isCanonical === true && isSystemOwner(ctx.auth.userId);

        // The charter fee and the league, its clubs, coaches and rosters commit together: a
        // failed write refunds nothing because nothing was charged
        return await ctx.db.$transaction(async (tx) => {
          if (input.requestId) {
            // A retried charter waits for the first behind the wallet lock, then gets its league
            await lockWallet(tx, ctx.user.id);
            const charged = await tx.exchangeTransaction.findUnique({
              where: { idempotencyKey: `sports:charter:${ctx.user.id}:${input.requestId}` },
              select: { metadata: true },
            });
            const leagueId = (charged?.metadata as { leagueId?: unknown } | null)?.leagueId;
            if (typeof leagueId === "string") {
              const { teams, ...league } = await tx.sportLeague.findUniqueOrThrow({
                where: { id: leagueId },
                include: { teams: { orderBy: { createdAt: "asc" } } },
              });
              return { ...league, teams };
            }
          }

          const leagueSlug = toWikiSlug(input.wikiSlug);
          const league = await tx.sportLeague.create({
            data: {
              name: input.name,
              sportPreset: input.sportPreset,
              archetype,
              teamCount: input.teamCount,
              nationAffiliation: input.nationAffiliation,
              isCanonical: canonical,
              wikiSlug: leagueSlug,
              wikiSource: leagueSlug ? (input.wikiSource ?? "ixwiki") : null,
              settings: input.settings as any,
              createdByUserId: ctx.user.id,
              status: "active",
            },
          });

          const teams = [];
          for (let i = 0; i < input.teamCount; i++) {
            const imported = input.teams?.[i];
            const teamName = imported?.name ?? `${input.name} Team ${i + 1}`;
            const teamSlug = toWikiSlug(imported?.wikiSlug);
            const team = await tx.sportTeam.create({
              data: {
                leagueId: league.id,
                name: teamName,
                shortName: `${teamName.slice(0, 3).toUpperCase()}${i + 1}`,
                color: `hsl(${(i * 360) / input.teamCount}, 70%, 50%)`,
                nationId: input.nationAffiliation ?? null,
                wikiSlug: teamSlug,
                wikiSource: teamSlug
                  ? (imported?.wikiSource ?? input.wikiSource ?? "ixwiki")
                  : null,
              },
            });

            const seed = teamIndexHash(league.id, i, 0);
            const coachData = generateCoach({ seed });
            await tx.sportCoach.create({
              data: {
                teamId: team.id,
                firstName: coachData.firstName,
                lastName: coachData.lastName,
                role: coachData.role ?? "Head Coach",
                age: coachData.age ?? 45,
                ratings: coachData.ratings as any,
                careerStage: coachData.careerStage ?? "prime",
                isActive: true,
              },
            });

            const roster = generateTeamRoster({
              sport: input.sportPreset as SportPresetKey,
              rosterSize: preset.rosterSize,
              seed,
            });
            await tx.sportPlayer.createMany({
              data: roster.map((p, j) => ({
                teamId: team.id,
                firstName: p.firstName ?? `Player`,
                lastName: p.lastName ?? `${j + 1}`,
                position: p.position ?? "Unset",
                number: j + 1,
                age: p.age ?? 22,
                careerStage: p.careerStage ?? "rookie",
                ratings: (p.ratings as any) ?? {},
                isActive: true,
              })),
            });

            teams.push(team);
          }

          await chargeSportsFeeTx(tx, {
            userId: ctx.user.id,
            amount: 500,
            type: "CHARTER_FEE",
            source: `LEAGUE_CREATE:${input.name}`,
            action: "charter",
            requestId: input.requestId,
            metadata: { leagueId: league.id },
            failure: "Insufficient balance to charter a league",
          });

          return {
            ...league,
            teams,
          };
        }, CHARTER_TRANSACTION);
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to create league",
        });
      }
    }),

  /**
   * The teams a league article names, for the creator's import step: an IxWiki page by default, or a page of a sister
   * wiki (`wiki`). A missing page names none; a wiki that cannot answer is SERVICE_UNAVAILABLE with its own words.
   */
  previewWikiTeams: readOnlyProcedure
    .use(iiwikiFeatureMiddleware("imports"))
    .input(
      z.object({
        wikiSlug: z.string().trim().min(1).max(500),
        wiki: wikiSourceSchema.default("ixwiki"),
      })
    )
    .query(async ({ ctx, input }) => {
      await assertTitleVisible(ctx, input.wikiSlug, input.wiki);
      const page = await getArticleWikitextShadow(input.wikiSlug, input.wiki);
      return storableLeagueTeams(extractLeagueTeams(page?.wikitext ?? ""), input.wiki).slice(
        0,
        MAX_LEAGUE_TEAMS
      );
    }),

  /**
   * "Publish to wiki": the league's standings written into its IxWiki article as the signed-in manager, through their
   * own wiki edit rights. An edit that landed meanwhile is `{ success: false, conflict: true }`, never overwritten.
   */
  publishStandingsToWiki: rateLimitedMutationProcedure
    .input(z.object({ leagueId: z.string().min(1).max(64) }))
    .mutation(async ({ ctx, input }) => {
      const league = await ctx.db.sportLeague.findUnique({
        where: { id: input.leagueId },
        select: { createdByUserId: true },
      });
      if (!league) throw new TRPCError({ code: "NOT_FOUND", message: "League not found" });
      assertCanManageLeague(ctx, league);
      return publishLeagueStandings(ctx, input.leagueId);
    }),

  updateLeague: rateLimitedMutationProcedure
    .input(
      z.object({
        id: z.string(),
        name: z.string().min(1).max(200).optional(),
        status: z.string().max(200).optional(),
        logo: imageUrlSchema.or(z.literal("")).nullable().optional(),
        coverImage: imageUrlSchema.or(z.literal("")).nullable().optional(),
        settings: z.record(z.string(), z.unknown()).optional(),
        tier: z.number().int().min(1).optional(),
        promotionCount: z.number().int().min(0).optional(),
        relegationCount: z.number().int().min(0).optional(),
        wikiSlug: z.string().max(500).nullable().optional(),
        wikiSource: wikiSourceSchema.nullable().optional(),
        isCanonical: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const { id, settings, wikiSlug, wikiSource, ...data } = input;

        const league = await ctx.db.sportLeague.findUnique({ where: { id } });
        if (!league) {
          throw new TRPCError({ code: "NOT_FOUND", message: "League not found" });
        }
        assertOwnsLeague(ctx, league);

        // Only system owners can modify isCanonical
        const isCanonical =
          input.isCanonical !== undefined
            ? input.isCanonical && isSystemOwner(ctx.auth.userId)
            : league.isCanonical;

        const nextWikiSlug = wikiSlug !== undefined ? toWikiSlug(wikiSlug) : league.wikiSlug;
        const wikiUpdate =
          wikiSlug !== undefined || wikiSource !== undefined
            ? {
                ...(wikiSlug !== undefined ? { wikiSlug: nextWikiSlug } : {}),
                wikiSource: nextWikiSlug ? (wikiSource ?? league.wikiSource ?? "ixwiki") : null,
              }
            : {};

        return ctx.db.sportLeague.update({
          where: { id },
          data: {
            ...data,
            isCanonical,
            ...wikiUpdate,
            ...(settings !== undefined ? { settings: settings as any } : {}),
          },
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to update league",
        });
      }
    }),

  deleteLeague: rateLimitedMutationProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const league = await ctx.db.sportLeague.findUnique({
          where: { id: input.id },
          include: {
            seasons: { where: { status: "completed" }, take: 1 },
          },
        });

        if (!league) {
          throw new TRPCError({ code: "NOT_FOUND", message: "League not found" });
        }
        assertOwnsLeague(ctx, league);

        if (league.seasons.length > 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Cannot delete league with completed seasons",
          });
        }

        await assertSportsEconomyOpen(ctx.db);
        await ctx.db.$transaction(async (tx) => {
          // Clubs, then their players (the transfer market's lock order), so no claim, bid or
          // answer lands between the checks below and the delete
          await tx.$queryRaw`SELECT id FROM "sport_teams" WHERE "leagueId" = ${league.id} FOR UPDATE`;
          await tx.$queryRaw`SELECT id FROM "sport_players" WHERE "teamId" IN (SELECT id FROM "sport_teams" WHERE "leagueId" = ${league.id}) FOR UPDATE`;
          const teams = await tx.sportTeam.findMany({
            where: { leagueId: league.id },
            select: { id: true, ownerUserId: true },
          });
          // Clubs are claimed with Sovereigns and can't exist outside a league: the league stays
          // while another player owns one (they can move it out between seasons)
          if (teams.some((t) => t.ownerUserId && t.ownerUserId !== league.createdByUserId)) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Cannot delete a league while other players own clubs in it",
            });
          }

          // Hand back the escrow of every open bid the cascade would take with it: bids on these
          // clubs' players, and bids these clubs placed elsewhere
          const teamIds = teams.map((t) => t.id);
          const openBids = await tx.sportTransferBid.findMany({
            where: {
              status: "pending",
              OR: [
                { bidderTeamId: { in: teamIds } },
                { listing: { player: { teamId: { in: teamIds } } } },
              ],
            },
          });
          for (const bid of openBids) {
            await refundTransferBidTx(tx, bid, "expired");
          }
          // ...and the stakes on its unplayed matches
          await refundOpenPredictionsTx(tx, { leagueId: league.id });

          // Prisma cascade will handle teams > players > coaches
          await tx.sportLeague.delete({ where: { id: league.id } });
        });

        return { success: true };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to delete league",
        });
      }
    }),

  searchSportsEntities: rateLimitedPublicProcedure
    .input(z.object({ query: z.string().trim().min(2).max(100) }))
    .query(async ({ ctx, input }) => {
      try {
        const players = await ctx.db.sportPlayer.findMany({
          where: {
            OR: [
              { firstName: { contains: input.query, mode: "insensitive" } },
              { lastName: { contains: input.query, mode: "insensitive" } },
            ],
          },
          include: { team: true, transferListing: true },
          take: 20,
        });
        const teams = await ctx.db.sportTeam.findMany({
          where: {
            name: { contains: input.query, mode: "insensitive" },
          },
          include: { league: true },
          take: 20,
        });
        const leagues = await ctx.db.sportLeague.findMany({
          where: {
            name: { contains: input.query, mode: "insensitive" },
          },
          take: 20,
        });
        return {
          players: players.map((p) => ({
            id: p.id,
            name: `${p.firstName} ${p.lastName}`,
            position: p.position,
            teamName: p.team.name,
            listing: p.transferListing
              ? {
                  id: p.transferListing.id,
                  price: p.transferListing.price,
                  status: p.transferListing.status,
                }
              : null,
          })),
          teams: teams.map((t) => ({
            id: t.id,
            name: t.name,
            leagueName: t.league.name,
          })),
          leagues: leagues.map((l) => ({
            id: l.id,
            name: l.name,
            sportPreset: l.sportPreset,
          })),
        };
      } catch {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Search failed" });
      }
    }),

  transferTeam: rateLimitedMutationProcedure
    .input(z.object({ teamId: z.string(), targetLeagueId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const team = await ctx.db.sportTeam.findUnique({
          where: { id: input.teamId },
          include: { league: { select: { sportPreset: true } } },
        });
        if (!team) throw new TRPCError({ code: "NOT_FOUND", message: "Team not found" });
        if (team.ownerUserId !== ctx.user.id && !isSystemOwner(ctx.auth.userId)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "You do not manage this team" });
        }

        const targetLeague = await ctx.db.sportLeague.findUnique({
          where: { id: input.targetLeagueId },
          include: { _count: { select: { teams: true } } },
        });
        if (!targetLeague)
          throw new TRPCError({ code: "NOT_FOUND", message: "Target league not found" });
        if (targetLeague.id === team.leagueId) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "The team is already in that league",
          });
        }
        // Leagues have no open entry: a club joins only a league its mover runs (the creator or a
        // system owner), the rule that already guards every other league change
        assertCanManageLeague(ctx, targetLeague);
        if (targetLeague.sportPreset !== team.league.sportPreset) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "That league plays another sport" });
        }
        if (targetLeague._count.teams >= MAX_LEAGUE_TEAMS) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "That league is full" });
        }
        // Fixtures and standings name the club: it changes leagues only between seasons
        const midSeason = await ctx.db.sportSeason.count({
          where: { leagueId: { in: [team.leagueId, targetLeague.id] }, status: "in_progress" },
        });
        if (midSeason > 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Clubs cannot change leagues while either league has a season in progress",
          });
        }

        return ctx.db.sportTeam.update({
          where: { id: input.teamId },
          data: { leagueId: input.targetLeagueId },
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to transfer team",
        });
      }
    }),
});
