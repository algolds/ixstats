import type { PrismaClient } from "@prisma/client";
import * as z from "zod";
import { createTRPCRouter, rateLimitedMutationProcedure } from "~/server/api/trpc";
import { TRPCError } from "@trpc/server";
import { exchangeEndsAt } from "~/lib/diplomacy/cultural-exchange-lifecycle";
import { clockForCountry } from "~/server/shared/realm-time";

import { normalizeFlagUrl } from "~/lib/flags/normalization";
import { assertCountryWriteAccess } from "~/server/shared/country-authorization";
import { assertSameRealm } from "~/server/shared/same-realm-guard";

/** Joining needs a running public exchange the nation is not hosting or in already, with room left. */
function assertJoinable(
  exchange: {
    status: string;
    isPublic: boolean;
    maxParticipants: number | null;
    hostCountryId: string;
    participatingCountries: Array<{ countryId: string }>;
  } | null,
  countryId: string
): asserts exchange {
  if (!exchange) throw new TRPCError({ code: "NOT_FOUND", message: "Cultural exchange not found" });
  const refusal =
    exchange.status !== "active"
      ? "This exchange is not running."
      : !exchange.isPublic
        ? "This exchange is invitation only."
        : exchange.hostCountryId === countryId
          ? "You are hosting this exchange."
          : exchange.participatingCountries.some((p) => p.countryId === countryId)
            ? "Your nation is already taking part."
            : exchange.maxParticipants !== null &&
                exchange.participatingCountries.length >= exchange.maxParticipants
              ? "This exchange is full."
              : null;
  if (refusal) throw new TRPCError({ code: "BAD_REQUEST", message: refusal });
}

/** A nation's own name and flag for an exchange's record: never the ones a request claims. */
async function nameAndFlag(db: Pick<PrismaClient, "country">, countryId: string) {
  const country = await db.country.findUnique({
    where: { id: countryId },
    select: { name: true, flag: true },
  });
  if (!country) throw new TRPCError({ code: "NOT_FOUND", message: "Country not found" });
  return country;
}

/** Exchanges a nation may host at once, planned or running. */
const MAX_OPEN_EXCHANGES = 3;

/** A date the exchange runs on: anything Date can parse (an unparseable one reached Prisma as Invalid Date). */
const dateInput = z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Not a valid date.");

export const diplomaticCulturalExchangesCoreMutationsRouter = createTRPCRouter({
  createCulturalExchange: rateLimitedMutationProcedure
    .input(
      z
        .object({
          title: z.string().trim().min(1).max(100),
          type: z.enum([
            "festival",
            "exhibition",
            "education",
            "cuisine",
            "arts",
            "sports",
            "technology",
            "diplomacy",
            "music",
            "film",
            "environmental",
            "science",
            "trade",
            "humanitarian",
            "agriculture",
            "heritage",
            "youth",
          ]),
          description: z.string().max(5_000),
          narrative: z.string().max(5_000).optional(),
          objectives: z.array(z.string().max(1_000)).max(50).optional(),
          isPublic: z.boolean().optional().default(true),
          maxParticipants: z.number().optional(),
          hostCountryId: z.string(),
          participantCountryId: z.string().optional(),
          /** Several specific nations to take part (with or alongside `participantCountryId`). */
          participantCountryIds: z.array(z.string()).max(50).optional(),
          startDate: dateInput,
          endDate: dateInput,
          autoCreateMissions: z.boolean().optional().default(true),
          embassyMissionId: z.string().optional(), // Link to existing embassy mission
        })
        .refine((v) => Date.parse(v.endDate) >= Date.parse(v.startDate), {
          message: "The exchange cannot end before it starts.",
          path: ["endDate"],
        })
    )
    .mutation(async ({ ctx, input }) => {
      await assertCountryWriteAccess(ctx, input.hostCountryId);
      // Every named participant, once, never the host.
      const participantIds = [
        ...new Set([
          ...(input.participantCountryId ? [input.participantCountryId] : []),
          ...(input.participantCountryIds ?? []),
        ]),
      ].filter((id) => id !== input.hostCountryId);
      if (input.maxParticipants != null && participantIds.length > input.maxParticipants) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `You invited ${participantIds.length} nations; the exchange allows ${input.maxParticipants}.`,
        });
      }
      for (const id of participantIds) {
        await assertSameRealm(ctx.db, input.hostCountryId, id);
      }

      // Validate embassy mission if provided
      if (input.embassyMissionId) {
        const mission = await ctx.db.embassyMission.findUnique({
          where: { id: input.embassyMissionId },
          include: {
            embassy: {
              select: {
                id: true,
                hostCountryId: true,
                guestCountryId: true,
                name: true,
                influence: true,
                status: true,
              },
            },
          },
        });

        if (!mission) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Embassy mission not found" });
        }

        if (mission.type !== "cultural_outreach") {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Can only link to cultural_outreach missions",
          });
        }

        if (mission.embassy.guestCountryId !== input.hostCountryId) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Mission must belong to your country's embassy",
          });
        }

        if (mission.status !== "active") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Can only link to active missions" });
        }
      }

      const host = await nameAndFlag(ctx.db, input.hostCountryId);
      // The host nation's clock; every nation in the exchange shares its realm.
      const hostClock = await clockForCountry(ctx.db, input.hostCountryId);
      const hostNow = hostClock.now();
      // Its embassy missions pay out on the end date, so one already over would pay at once
      if (exchangeEndsAt(new Date(input.endDate)) <= hostNow) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "The exchange must end today or later on your realm's calendar.",
        });
      }

      const exchange = await ctx.db.$transaction(async (tx) => {
        // One host's creations go one at a time, so several at once cannot pass the cap together
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`exchange:${input.hostCountryId}`}))`;
        const open = await tx.culturalExchange.count({
          where: { hostCountryId: input.hostCountryId, status: { in: ["planning", "active"] } },
        });
        if (open >= MAX_OPEN_EXCHANGES) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Your nation already hosts ${MAX_OPEN_EXCHANGES} open exchanges. Wait for one to end, or cancel one.`,
          });
        }
        return tx.culturalExchange.create({
          data: {
            title: input.title,
            type: input.type,
            description: input.description,
            narrative: input.narrative,
            objectives: input.objectives ? JSON.stringify(input.objectives) : null,
            isPublic: input.isPublic,
            maxParticipants: input.maxParticipants,
            hostCountryId: input.hostCountryId,
            hostCountryName: host.name,
            hostCountryFlag: normalizeFlagUrl(host.flag),
            startDate: new Date(input.startDate),
            endDate: new Date(input.endDate),
            ixTimeContext: hostNow,
            status: "planning",
          },
        });
      });

      // A participant record for each named participant country that exists
      let participantCount = 0;
      for (const participantId of participantIds) {
        const participantCountry = await ctx.db.country.findUnique({
          where: { id: participantId },
          select: { name: true, flag: true },
        });
        if (!participantCountry) continue;

        await ctx.db.culturalExchangeParticipant.create({
          data: {
            exchangeId: exchange.id,
            countryId: participantId,
            countryName: participantCountry.name,
            flagUrl: normalizeFlagUrl(participantCountry.flag),
            role: "participant",
          },
        });
        participantCount++;
      }
      if (participantCount > 0) {
        await ctx.db.culturalExchange.update({
          where: { id: exchange.id },
          data: { participants: participantCount },
        });
      }

      // Auto-create cultural_outreach embassy missions if enabled
      if (input.autoCreateMissions) {
        try {
          // The host's active embassies in nations of its own realm (one from before the realm rule gets no mission)
          const embassies = await ctx.db.embassy.findMany({
            where: {
              guestCountryId: input.hostCountryId,
              status: "active",
              hostCountry: { realmId: hostClock.realmId },
            },
          });

          // Shared mission parameters — identical for every embassy, so compute once
          // and batch-insert with createMany instead of N individual create() calls. (audit B3)
          const duration = Math.ceil(
            (new Date(input.endDate).getTime() - new Date(input.startDate).getTime()) /
              (1000 * 60 * 60 * 24)
          ); // Duration in days
          const completesAt = new Date(
            new Date(input.startDate).getTime() + duration * 24 * 60 * 60 * 1000
          );

          // Calculate mission rewards based on exchange potential
          const baseInfluence = 30; // Base for cultural exchanges
          const baseReputation = 20;
          const baseExperience = 100;

          await ctx.db.embassyMission.createMany({
            data: embassies.map((embassy) => ({
              embassyId: embassy.id,
              name: `Cultural Outreach: ${input.title}`,
              type: "cultural_outreach",
              description: `Promote ${input.title} (${input.type}) to strengthen cultural ties with ${embassy.hostCountryId}`,
              difficulty: "medium",
              status: "active",
              requiredStaff: 1,
              requiredLevel: 1,
              cost: 5000,
              duration: duration,
              startedAt: new Date(input.startDate),
              completesAt: completesAt,
              experienceReward: baseExperience,
              influenceReward: baseInfluence,
              reputationReward: baseReputation,
              economicReward: 0,
              progress: 0,
              successChance: 65, // Base success chance for cultural missions
              ixTimeStarted: hostNow,
              // The exchange's dates are the host realm's calendar dates already
              ixTimeCompletes: completesAt.getTime(),
              culturalExchangeId: exchange.id,
            })),
          });
        } catch (error) {
          console.error(
            "[Diplomatic] Failed to auto-create embassy missions for cultural exchange:",
            error
          );
          // Don't fail the whole operation if mission creation fails
        }
      }

      return exchange;
    }),

  joinCulturalExchange: rateLimitedMutationProcedure
    .input(
      z.object({
        exchangeId: z.string(),
        countryId: z.string(),
        // Co-hosts are the host's to name; a joiner takes part or observes
        role: z.enum(["participant", "observer"]).default("participant"),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await assertCountryWriteAccess(ctx, input.countryId);

      const exchange = await ctx.db.culturalExchange.findUnique({
        where: { id: input.exchangeId },
        select: {
          title: true,
          type: true,
          status: true,
          isPublic: true,
          maxParticipants: true,
          hostCountryId: true,
          hostCountryName: true,
          participatingCountries: { select: { countryId: true } },
        },
      });
      assertJoinable(exchange, input.countryId);
      await assertSameRealm(ctx.db, input.countryId, exchange.hostCountryId);
      const joiner = await nameAndFlag(ctx.db, input.countryId);

      const participant = await ctx.db.culturalExchangeParticipant.create({
        data: {
          exchangeId: input.exchangeId,
          countryId: input.countryId,
          countryName: joiner.name,
          flagUrl: normalizeFlagUrl(joiner.flag),
          role: input.role,
        },
      });

      // Update participant count
      await ctx.db.culturalExchange.update({
        where: { id: input.exchangeId },
        data: {
          participants: {
            increment: 1,
          },
        },
      });

      return participant;
    }),
});
