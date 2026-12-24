/**
 * MyLeague — Sports Teams Router
 *
 * tRPC router for team directory, profiles, claims, and edits.
 */

import * as z from "zod";
import { imageUrlSchema } from "~/server/shared/image-url-schema";
import { createTRPCRouter, publicProcedure, rateLimitedMutationProcedure } from "~/server/api/trpc";
import { TRPCError } from "@trpc/server";
import { exchangeService } from "~/lib/vault/exchange-service";
import { isSystemOwner } from "~/lib/auth";
import { countStorePurchases } from "~/lib/vault/store-purchases";
import { assertSportsEconomyOpen, MAX_LEAGUE_TEAMS } from "~/server/api/routers/sports/_shared";
import { assertCanManageLeague } from "~/server/api/routers/sports/league-access";
import { toWikiSlug } from "~/lib/sports/league-wiki";
import { wikiSourceSchema } from "~/lib/wiki-os/wiki-source-availability";

function normalizeTeamWikiWrite(
  input: { wikiSlug?: string | null; wikiSource?: string | null },
  existing: { wikiSlug: string | null; wikiSource?: string | null }
): { wikiSlug?: string | null; wikiSource?: string | null } {
  if (input.wikiSlug === undefined && input.wikiSource === undefined) return {};
  const nextSlug = input.wikiSlug !== undefined ? toWikiSlug(input.wikiSlug) : existing.wikiSlug;
  return {
    ...(input.wikiSlug !== undefined ? { wikiSlug: nextSlug } : {}),
    wikiSource: nextSlug ? (input.wikiSource ?? existing.wikiSource ?? "ixwiki") : null,
  };
}

/** One team's changes in a bulk edit: `updateTeam`'s fields plus the short name, without the images. */
const TeamPatch = z.object({
  id: z.string(),
  name: z.string().min(1).max(200).optional(),
  shortName: z.string().max(20).nullable().optional(),
  color: z.string().optional(),
  nationId: z.string().nullable().optional(),
  wikiSlug: z.string().max(500).nullable().optional(),
  wikiSource: wikiSourceSchema.nullable().optional(),
});

export const sportsTeamsRouter = createTRPCRouter({
  getTeam: publicProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    try {
      const team = await ctx.db.sportTeam.findUnique({
        where: { id: input.id },
        include: {
          league: { select: { id: true, name: true, sportPreset: true, archetype: true } },
          players: { where: { isActive: true }, orderBy: { position: "asc" } },
          coaches: { where: { isActive: true } },
          seasons: {
            include: {
              season: { select: { id: true, seasonNumber: true, status: true } },
            },
            orderBy: { season: { seasonNumber: "desc" } },
          },
          nation: { select: { id: true, name: true } },
        },
      });

      if (!team) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Team not found" });
      }

      return team;
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to fetch team",
      });
    }
  }),

  updateTeam: rateLimitedMutationProcedure
    .input(
      z.object({
        id: z.string(),
        name: z.string().min(1).max(200).optional(),
        color: z.string().max(64).optional(),
        nationId: z.string().optional(),
        logo: imageUrlSchema.or(z.literal("")).nullable().optional(),
        coverImage: imageUrlSchema.or(z.literal("")).nullable().optional(),
        wikiSlug: z.string().max(500).nullable().optional(),
        wikiSource: wikiSourceSchema.nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const { id, wikiSlug, wikiSource, ...data } = input;

        const team = await ctx.db.sportTeam.findUnique({
          where: { id },
          include: { league: { select: { createdByUserId: true } } },
        });
        if (!team) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Team not found" });
        }
        // Team owner, the league creator, or a system admin may edit a team.
        const canEdit =
          team.ownerUserId === ctx.user.id ||
          team.league?.createdByUserId === ctx.user.id ||
          isSystemOwner(ctx.auth.userId);
        if (!canEdit) {
          throw new TRPCError({ code: "FORBIDDEN", message: "You do not manage this team" });
        }

        return ctx.db.sportTeam.update({
          where: { id },
          data: {
            ...data,
            ...normalizeTeamWikiWrite({ wikiSlug, wikiSource }, team),
          },
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to update team",
        });
      }
    }),

  /** The Teams tab's one Save: every patched team is in the league, or nothing is written. */
  updateTeams: rateLimitedMutationProcedure
    .input(
      z.object({
        leagueId: z.string(),
        teams: z.array(TeamPatch).min(1).max(MAX_LEAGUE_TEAMS),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const league = await ctx.db.sportLeague.findUnique({
        where: { id: input.leagueId },
        select: { createdByUserId: true },
      });
      if (!league) {
        throw new TRPCError({ code: "NOT_FOUND", message: "League not found" });
      }
      // A team owner may edit only their own team, so a bulk edit is the league creator's or an admin's.
      assertCanManageLeague(ctx, league);

      const ids = input.teams.map((team) => team.id);
      if (new Set(ids).size !== ids.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "A team is listed twice" });
      }

      return ctx.db.$transaction(async (tx) => {
        const inLeague = await tx.sportTeam.findMany({
          where: { id: { in: ids }, leagueId: input.leagueId },
          select: { id: true, wikiSlug: true, wikiSource: true },
        });
        if (inLeague.length !== ids.length) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Every team must belong to this league",
          });
        }
        const byId = new Map(inLeague.map((t) => [t.id, t]));
        for (const { id, wikiSlug, wikiSource, ...data } of input.teams) {
          const existing = byId.get(id)!;
          await tx.sportTeam.update({
            where: { id },
            data: {
              ...data,
              ...normalizeTeamWikiWrite({ wikiSlug, wikiSource }, existing),
            },
          });
        }
        return { updated: input.teams.length };
      });
    }),

  claimTeam: rateLimitedMutationProcedure
    .input(z.object({ teamId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const team = await ctx.db.sportTeam.findUnique({
          where: { id: input.teamId },
          include: { league: true },
        });
        if (!team) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Team not found" });
        }

        if (team.ownerUserId) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Team is already claimed",
          });
        }

        // Fetch user's SPEND_BOOST transactions to verify purchased store upgrades (a purchase
        // an admin revoked no longer counts)
        const userTxs = await ctx.db.vaultTransaction.findMany({
          where: {
            vault: { userId: ctx.user.id },
            type: "SPEND_BOOST",
          },
          select: { metadata: true },
        });
        const upgradesOwned = countStorePurchases(userTxs);
        const checkUpgradeOwned = (upgradeId: string): boolean =>
          (upgradesOwned[upgradeId] ?? 0) > 0;

        // 1. Verify MyClub Team License
        const ownsClubLicense = checkUpgradeOwned("upgrade_myclub_license");
        if (!ownsClubLicense) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message:
              "You must purchase the MyClub Team License Token (5,000 Vault Credits) from the Vault Store to claim a team.",
          });
        }

        // 2. Verify MyLeague Franchise Pass for canonical leagues
        if (team.league?.isCanonical) {
          const ownsFranchisePass = checkUpgradeOwned("upgrade_myleague_franchise");
          if (!ownsFranchisePass) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message:
                "You must purchase the MyLeague Franchise Pass (2,500 Vault Credits) from the Vault Store to claim a team in an official canonical league.",
            });
          }
        }

        await assertSportsEconomyOpen(ctx.db);
        return await ctx.db.$transaction(async (tx) => {
          // Take the club only while it is still unowned, in the transaction that charges for
          // it: of two concurrent claimers one matches nothing, pays nothing and is refused
          const claimed = await tx.sportTeam.updateMany({
            where: { id: input.teamId, ownerUserId: null },
            data: { ownerUserId: ctx.user.id },
          });
          if (claimed.count !== 1) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "Team is already claimed" });
          }

          const spend = await exchangeService.spend(
            ctx.user.id,
            50,
            "CHARTER_FEE",
            `TEAM_CLAIM:${input.teamId}`,
            tx
          );
          if (!spend.success) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: spend.message ?? "Insufficient balance to claim team",
            });
          }

          return tx.sportTeam.findUniqueOrThrow({ where: { id: input.teamId } });
        });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to claim team",
        });
      }
    }),

  getPlayer: publicProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    try {
      const player = await ctx.db.sportPlayer.findUnique({
        where: { id: input.id },
        include: {
          team: {
            select: {
              id: true,
              name: true,
              shortName: true,
              color: true,
              logo: true,
              leagueId: true,
              league: { select: { id: true, name: true, sportPreset: true } },
            },
          },
        },
      });

      if (!player) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Player not found" });
      }

      return player;
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to fetch athlete",
      });
    }
  }),
});
