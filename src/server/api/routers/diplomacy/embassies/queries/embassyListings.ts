import * as z from "zod";
import type { Prisma } from "@prisma/client";
import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { TRPCError } from "@trpc/server";

import { normalizeFlagUrl } from "~/lib/flags/normalization";
import { countriesWithWriteAccess } from "~/server/shared/country-authorization";
import { isHiddenFromViewer } from "~/server/shared/profile-visibility";
import { clockForCountry } from "~/server/shared/realm-time";
import { missionTimeProgress } from "~/lib/diplomacy/embassy-mission-sweep";

const COUNTRY_SELECT = {
  select: { id: true, name: true, flag: true, slug: true, economicTier: true },
} as const;
const LISTING_INCLUDE = { hostCountry: COUNTRY_SELECT, guestCountry: COUNTRY_SELECT } as const;

type ListedEmbassy = Prisma.EmbassyGetPayload<{ include: typeof LISTING_INCLUDE }>;
type ListedCountry = ListedEmbassy["hostCountry"] | undefined;

const nameOf = (c: ListedCountry) => c?.name ?? "Unknown";
const flagOf = (c: ListedCountry) => normalizeFlagUrl(c?.flag) ?? null;
const slugOf = (c: ListedCountry) => c?.slug ?? null;

/** Key of a nation pair, whichever side is first. */
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/**
 * An embassy as the network view lists it, seen from `countryId`. Budget fields only for funders. `strength` is the
 * pair's relation strength (the one standing scale), null when they have no relation record.
 */
function embassyListing(
  embassy: ListedEmbassy,
  countryId: string,
  funders: Set<string>,
  strengthByPair: Map<string, number>
) {
  const isHost = embassy.hostCountryId === countryId;
  const budgetVisible = funders.has(embassy.guestCountryId);
  const partnerCountry = isHost ? embassy.guestCountry : embassy.hostCountry;
  const services: string[] | null = embassy.services ? JSON.parse(embassy.services) : null;

  return {
    id: embassy.id,
    name: embassy.name, // Embassy name/title
    hostCountryId: embassy.hostCountryId,
    guestCountryId: embassy.guestCountryId,
    hostCountry: nameOf(embassy.hostCountry),
    hostCountryFlag: flagOf(embassy.hostCountry),
    hostCountrySlug: slugOf(embassy.hostCountry),
    guestCountry: nameOf(embassy.guestCountry),
    guestCountryFlag: flagOf(embassy.guestCountry),
    guestCountrySlug: slugOf(embassy.guestCountry),
    // Economic tiers drive the relative-development badge on the network card.
    hostCountryTier: embassy.hostCountry?.economicTier ?? null,
    guestCountryTier: embassy.guestCountry?.economicTier ?? null,
    countryId: partnerCountry?.id ?? null,
    country: nameOf(partnerCountry),
    countryFlag: flagOf(partnerCountry),
    countrySlug: slugOf(partnerCountry),
    status: embassy.status,
    strength: strengthByPair.get(pairKey(embassy.hostCountryId, embassy.guestCountryId)) ?? null,
    role: isHost ? ("host" as const) : ("guest" as const),
    ambassadorName: embassy.ambassadorName,
    location: embassy.location,
    staffCount: embassy.staffCount,
    services: services ?? [],
    establishedAt: embassy.establishedAt.toISOString(),
    level: embassy.level,
    experience: embassy.experience,
    influence: embassy.influence,
    budget: budgetVisible ? embassy.budget : undefined,
    maintenanceCost: budgetVisible ? embassy.maintenanceCost : undefined,
    securityLevel: embassy.securityLevel,
    specialization: embassy.specialization,
    specializationLevel: embassy.specializationLevel,
    lastMaintenance: embassy.lastMaintenancePaid?.toISOString() ?? null,
    updatedAt: embassy.updatedAt.toISOString(),
  };
}

export const diplomaticEmbassiesQueriesEmbassyListingsRouter = createTRPCRouter({
  // Embassy Network Operations
  getEmbassies: publicProcedure
    .input(
      z.object({
        countryId: z.string(),
      })
    )
    .query(async ({ ctx, input }) => {
      if (await isHiddenFromViewer(ctx, input.countryId, "hideDiplomaticOps")) return [];
      const embassies = await ctx.db.embassy.findMany({
        where: {
          OR: [{ hostCountryId: input.countryId }, { guestCountryId: input.countryId }],
        },
        orderBy: { establishedAt: "desc" },
        include: LISTING_INCLUDE,
      });

      // An embassy's budget belongs to the nation that runs it (the guest): only its owner and
      // privileged roles see `budget` and `maintenanceCost`.
      const funders = await countriesWithWriteAccess(
        ctx,
        embassies.map((e) => e.guestCountryId)
      );

      const partners = embassies.map((e) =>
        e.hostCountryId === input.countryId ? e.guestCountryId : e.hostCountryId
      );
      const relations = await ctx.db.diplomaticRelation.findMany({
        where: {
          OR: [
            { country1: input.countryId, country2: { in: partners } },
            { country2: input.countryId, country1: { in: partners } },
          ],
        },
        select: { country1: true, country2: true, strength: true },
      });
      const strengthByPair = new Map(
        relations.map((r) => [pairKey(r.country1, r.country2), r.strength])
      );

      return embassies.map((embassy) =>
        embassyListing(embassy, input.countryId, funders, strengthByPair)
      );
    }),

  // Embassy Management
  getEmbassyDetails: publicProcedure
    .input(z.object({ embassyId: z.string() }))
    .query(async ({ ctx, input }) => {
      const embassy = await ctx.db.embassy.findUnique({
        where: { id: input.embassyId },
        include: {
          missions: {
            where: { status: { in: ["active", "completed"] } },
            orderBy: { createdAt: "desc" },
            take: 10,
          },
          hostCountry: { select: { name: true, hideDiplomaticOps: true } },
          guestCountry: { select: { name: true, realmId: true, hideDiplomaticOps: true } },
        },
      });

      const played = await countriesWithWriteAccess(ctx, [
        embassy?.guestCountryId,
        embassy?.hostCountryId,
      ]);
      const hidden =
        played.size === 0 &&
        (embassy?.hostCountry.hideDiplomaticOps || embassy?.guestCountry.hideDiplomaticOps);
      if (!embassy || hidden) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Embassy not found" });
      }

      // The running nation's (guest's) budget: its owner and privileged roles only.
      const budgetVisible = played.has(embassy.guestCountryId);
      // Its missions run on the guest nation's calendar (the exchange's host)
      const missionNow = new Date((await clockForCountry(ctx.db, embassy.guestCountry)).now());

      return {
        ...embassy,
        budget: budgetVisible ? embassy.budget : undefined,
        maintenanceCost: budgetVisible ? embassy.maintenanceCost : undefined,
        hostCountryName: embassy.hostCountry?.name,
        guestCountryName: embassy.guestCountry?.name,
        // Cultural-outreach missions run on a clock; show elapsed time, not the stored 0.
        missions: embassy.missions.map((m) =>
          m.status === "active" ? { ...m, progress: missionTimeProgress(m, missionNow) } : m
        ),
        maintenanceDue:
          embassy.lastMaintenancePaid < new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
        availableMissions: embassy.currentMissions < embassy.maxMissions,
        // Profile fields
        description: embassy.description ?? null,
        strategicPriorities: embassy.strategicPriorities ?? null,
        partnershipGoals: embassy.partnershipGoals ?? null,
        keyAchievements: embassy.keyAchievements ?? null,
      };
    }),
});
