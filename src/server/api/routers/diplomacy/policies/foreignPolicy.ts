import * as z from "zod";
import type { PrismaClient } from "@prisma/client";
import {
  createTRPCRouter,
  publicProcedure,
  protectedProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { TRPCError } from "@trpc/server";

import { generateDiplomaticNews } from "~/lib/diplomacy/news-generator";
import { computeForeignPolicyImpact } from "~/lib/statecraft/foreign-policy";
import {
  assertCountryWriteAccess,
  countriesWithWriteAccess,
} from "~/server/shared/country-authorization";
import { isHiddenFromViewer } from "~/server/shared/profile-visibility";
import { clocksForRealms, pickClock } from "~/server/shared/realm-time";
import { assertRealmsMatch, assertSameRealm } from "~/server/shared/same-realm-guard";
import {
  COOPERATIVE_FP_TYPES,
  PROPOSAL_STATUS,
  expireStaleDiplomaticProposals,
  isProposalExpired,
  proposalExpiresAt,
  proposalExpiryCutoff,
} from "~/lib/diplomacy/proposal-lifecycle";
import { notifyCountryOwners } from "./notify";
import { acceptSummit } from "./summits";
import { SUMMIT_TYPE } from "~/lib/diplomacy/summits";
import { StorytellerEffectType } from "~/lib/economy/calculations";
import { createStorytellerEffects } from "~/lib/economy/storyteller-effects";
import { getStandingBand } from "~/lib/diplomacy/relation-bands";
import {
  FP_EFFECT_YEARS,
  endForeignPolicyAction,
  foreignPolicyEffectKey,
  hostileActionExpiresAt,
  initiatorEffectDescription,
  targetEffectDescription,
} from "~/lib/diplomacy/foreign-policy-effects";

// Cooperative actions need the target's consent before they take effect; hostile ones
// are unilateral. See plans/statecraft-stage2.md (S2.C).
const COOPERATIVE_FP = new Set<string>(COOPERATIVE_FP_TYPES);

/** Whether the action took effect: a cooperative one that "expired" was never answered, a hostile one ran its course. */
const wasEnacted = (action: { status: string; actionType: string }): boolean =>
  action.status === "active" ||
  action.status === "lifted" ||
  (action.status === "expired" && !COOPERATIVE_FP.has(action.actionType));

const FP_LABELS: Record<string, string> = {
  free_trade: "free trade agreement",
  military_alliance: "military alliance",
  summit: "summit",
};

/** Mark a stale pending proposal expired and refuse the action with a clear message. */
async function rejectExpiredProposal(
  db: PrismaClient,
  action: { id: string; createdAt: Date }
): Promise<never> {
  await db.foreignPolicyAction.updateMany({
    where: { id: action.id, status: PROPOSAL_STATUS.pending },
    data: { status: PROPOSAL_STATUS.expired },
  });
  throw new TRPCError({
    code: "BAD_REQUEST",
    message: `This proposal expired on ${proposalExpiresAt(action.createdAt).toISOString().slice(0, 10)} without an answer.`,
  });
}

/**
 * Apply a foreign-policy action's stored effects and flip its status to "active":
 * storyteller effects on both sides, relation strength + bilateral trade. Used by
 * proposeForeignPolicyAction (hostile, immediate) and respondToForeignPolicyProposal
 * (cooperative, on accept).
 *
 * `claimFrom` is the status the row must still have. When set (accept path) the row is
 * claimed atomically inside the transaction (`updateMany where status = claimFrom`), so a
 * concurrent accept/decline cannot enact it twice or enact a declined proposal. When null
 * (hostile path) the row was just created as "active" and its effects have not been applied.
 */
async function enactForeignPolicyEffects(
  db: PrismaClient,
  actionId: string,
  claimFrom: "proposed" | null
) {
  const action = await db.foreignPolicyAction.findUnique({
    where: { id: actionId },
    include: {
      initiator: { select: { id: true, name: true } },
      target: { select: { id: true, name: true } },
    },
  });
  // Null when this call did not enact it (gone, or another accept claimed it first): only the enacting call notifies.
  if (!action || (claimFrom && action.status !== claimFrom)) return null;

  const relation = await db.diplomaticRelation.findFirst({
    where: {
      OR: [
        { country1: action.initiatorId, country2: action.targetId },
        { country1: action.targetId, country2: action.initiatorId },
      ],
    },
  });
  const [c1, c2] =
    action.initiatorId < action.targetId
      ? [action.initiatorId, action.targetId]
      : [action.targetId, action.initiatorId];
  const trade = await db.bilateralTrade.findUnique({
    where: { country1Id_country2Id: { country1Id: c1, country2Id: c2 } },
  });

  // GDP impacts are level shifts (0.003 = +0.3% GDP), phased in over FP_EFFECT_YEARS and kept.
  const inputType =
    action.actionType === "free_trade"
      ? StorytellerEffectType.TRADE_AGREEMENT
      : StorytellerEffectType.GDP_LEVEL_ADJUSTMENT;

  const tradeMultiplier =
    action.actionType === "embargo"
      ? 0.2
      : action.actionType === "blockade"
        ? 0.05
        : action.actionType === "sanction"
          ? 0.7
          : action.actionType === "free_trade"
            ? 1.25
            : 1.0;
  const newStrength = relation
    ? Math.max(0, Math.min(100, (relation.strength ?? 50) + action.relationshipDelta))
    : null;
  const actionDescription = initiatorEffectDescription(action);

  const enacted = await db.$transaction(async (tx) => {
    if (claimFrom) {
      const claimed = await tx.foreignPolicyAction.updateMany({
        where: { id: action.id, status: claimFrom },
        data: { status: "active" },
      });
      if (claimed.count === 0) return false;
    }
    // Keyed by the action (not the actor) so lifting it can end exactly these effects:
    // endForeignPolicyAction (lib/diplomacy/foreign-policy-effects.ts).
    await createStorytellerEffects(tx, [
      {
        countryId: action.initiatorId,
        inputType,
        value: action.initiatorGdpImpact,
        description: actionDescription,
        duration: FP_EFFECT_YEARS,
        createdBy: foreignPolicyEffectKey(action.id),
      },
      {
        countryId: action.targetId,
        inputType,
        value: action.targetGdpImpact,
        description: targetEffectDescription(action),
        duration: FP_EFFECT_YEARS,
        createdBy: foreignPolicyEffectKey(action.id),
      },
    ]);
    if (relation && newStrength !== null) {
      await tx.diplomaticRelation.update({
        where: { id: relation.id },
        data: {
          strength: newStrength,
          relationship: getStandingBand(newStrength).key,
          lastContact: new Date(),
          tradeVolume:
            action.actionType === "embargo" || action.actionType === "blockade"
              ? (relation.tradeVolume ?? 0) * 0.3
              : action.actionType === "free_trade"
                ? (relation.tradeVolume ?? 0) * 1.2
                : relation.tradeVolume,
        },
      });
    }
    if (trade) {
      await tx.bilateralTrade.update({
        where: { id: trade.id },
        data: {
          tradeVolume: trade.tradeVolume * tradeMultiplier,
          exportsFrom1: trade.exportsFrom1 * tradeMultiplier,
          exportsFrom2: trade.exportsFrom2 * tradeMultiplier,
          tradeBalance1: (trade.exportsFrom1 - trade.exportsFrom2) * tradeMultiplier,
        },
      });
    }
    return true;
  });
  if (!enacted) return null;

  const newsType =
    action.actionType === "embargo"
      ? "embargo_imposed"
      : action.actionType === "sanction"
        ? "sanction_imposed"
        : action.actionType === "free_trade"
          ? "free_trade_signed"
          : action.actionType === "military_alliance"
            ? "military_alliance_signed"
            : action.actionType === "blockade"
              ? "blockade_imposed"
              : null;
  if (newsType) {
    void generateDiplomaticNews(db, action.initiatorId, newsType, {
      countryName: action.initiator.name,
      targetName: action.target.name,
      severity: action.severity,
      reason: action.reason ?? undefined,
    });
  }

  return db.foreignPolicyAction.findUnique({
    where: { id: action.id },
    include: {
      initiator: { select: { id: true, name: true } },
      target: { select: { id: true, name: true } },
    },
  });
}

// Helper functions for cultural exchange <-> embassy mission integration
/** Advisory-lock namespace serialising one (initiator, target, type) foreign-policy open. */
const FP_OPEN_LOCK_NAMESPACE = 51002;

/** Relationship-strength gates: no free trade with a hostile nation, no embargo or blockade on a close ally. */
function assertRelationAllowsAction(actionType: string, strength: number) {
  if (actionType === "free_trade" && strength < 20) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Cannot sign a free trade agreement with a hostile nation (relationship < 20).",
    });
  }
  if ((actionType === "embargo" || actionType === "blockade") && strength > 80) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Cannot impose embargo/blockade on a close ally (relationship > 80).",
    });
  }
}

const impactParty = (country: {
  currentGdpPerCapita: number | null;
  currentPopulation: number | null;
}) => ({
  gdpPerCapita: country.currentGdpPerCapita ?? 10000,
  population: country.currentPopulation ?? 1000000,
});

interface OpenForeignPolicyInput {
  initiatorId: string;
  targetId: string;
  actionType: "embargo" | "sanction" | "free_trade" | "military_alliance" | "blockade";
  severity: "light" | "moderate" | "severe";
  reason?: string;
  description?: string;
}

/**
 * Opens a foreign-policy action from one nation toward another: a cooperative one waits for the target's consent
 * (its owner is notified), a hostile one is enacted at once. The one path for a player's proposal and an approved
 * alliance collective action.
 */
export async function openForeignPolicyAction(db: PrismaClient, input: OpenForeignPolicyInput) {
  const { initiatorId } = input;
  if (initiatorId === input.targetId) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Cannot enact foreign policy against your own country.",
    });
  }

  // Check relationship strength for validity
  const relation = await db.diplomaticRelation.findFirst({
    where: {
      OR: [
        { country1: initiatorId, country2: input.targetId },
        { country1: input.targetId, country2: initiatorId },
      ],
    },
  });

  assertRelationAllowsAction(input.actionType, relation?.strength ?? 50);

  // Stale pending proposals must not block a fresh one.
  await expireStaleDiplomaticProposals(db, { countryId: initiatorId });

  // Get both countries for GDP calculations
  const [initiator, target] = await Promise.all(
    [initiatorId, input.targetId].map((id) =>
      db.country.findUnique({
        where: { id },
        select: {
          id: true,
          name: true,
          realmId: true,
          currentGdpPerCapita: true,
          currentPopulation: true,
        },
      })
    )
  );

  if (!initiator || !target) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Country not found" });
  }
  assertRealmsMatch(initiator.realmId, target.realmId);

  // Target-scaled impact (shared pure fn — see plans/statecraft-stage2.md).
  const impact = computeForeignPolicyImpact({
    initiator: impactParty(initiator),
    target: impactParty(target),
    actionType: input.actionType,
    severity: input.severity,
  });

  // Cooperative actions await the target's consent; hostile ones are unilateral.
  const cooperative = COOPERATIVE_FP.has(input.actionType);

  // The duplicate check and the row it guards are one step under a per (initiator, target, type) lock, so two
  // concurrent proposals cannot both pass it (two enacted embargoes doubled the effects). Symmetric cooperative
  // agreements (free_trade, military_alliance) canonicalise the pair so A->B and B->A cannot both be open/active.
  const pairLockKey = cooperative
    ? `${[initiatorId, input.targetId].sort().join(":")}:${input.actionType}`
    : `${initiatorId}:${input.targetId}:${input.actionType}`;
  const created = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${FP_OPEN_LOCK_NAMESPACE}::int, hashtext(${pairLockKey}))`;
    const existingAction = await tx.foreignPolicyAction.findFirst({
      where: {
        ...(cooperative
          ? {
              OR: [
                { initiatorId, targetId: input.targetId },
                { initiatorId: input.targetId, targetId: initiatorId },
              ],
            }
          : { initiatorId, targetId: input.targetId }),
        actionType: input.actionType,
        status: { in: ["proposed", "active"] },
      },
      select: { id: true },
    });
    if (existingAction) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `An active ${input.actionType} already exists against this country.`,
      });
    }
    return tx.foreignPolicyAction.create({
      data: {
        initiatorId,
        targetId: input.targetId,
        actionType: input.actionType,
        category: impact.category,
        severity: input.severity,
        status: cooperative ? "proposed" : "active",
        initiatorGdpImpact: impact.initiatorGdpImpact,
        targetGdpImpact: impact.targetGdpImpact,
        relationshipDelta: impact.relationshipDelta,
        reason: input.reason,
        description: input.description,
      },
      include: {
        initiator: { select: { id: true, name: true } },
        target: { select: { id: true, name: true } },
      },
    });
  });

  // Cooperative → no effects yet; surfaces to the target via getForeignPolicyProposals.
  if (cooperative) {
    await notifyCountryOwners(db, [input.targetId], {
      title: "Diplomatic Proposal Received",
      message: `${initiator.name} proposes a ${FP_LABELS[input.actionType] ?? input.actionType} with ${target.name}. Review it in your diplomacy inbox.`,
      priority: "high",
      metadata: { foreignPolicyActionId: created.id, actionType: input.actionType },
    });
    return { ...created, pendingConsent: true };
  }

  // Hostile → enact immediately.
  const enacted = await enactForeignPolicyEffects(db, created.id, null);
  return enacted ?? created;
}

export const diplomaticPoliciesForeignPolicyRouter = createTRPCRouter({
  // Get active foreign policies for a country (as initiator or target)
  getActiveForeignPolicies: publicProcedure
    .input(
      z.object({
        countryId: z.string(),
        includeExpired: z.boolean().optional().default(false),
      })
    )
    .query(async ({ ctx, input }) => {
      if (await isHiddenFromViewer(ctx, input.countryId, "hideDiplomaticOps")) return [];
      // Pending proposals past their answer window count as expired, not live.
      const statusFilter = input.includeExpired
        ? {}
        : {
            AND: [
              {
                OR: [
                  { status: "active" },
                  { status: "proposed", createdAt: { gte: proposalExpiryCutoff() } },
                ],
              },
            ],
          };

      const found = await ctx.db.foreignPolicyAction.findMany({
        where: {
          OR: [{ initiatorId: input.countryId }, { targetId: input.countryId }],
          ...statusFilter,
        },
        include: {
          initiator: { select: { id: true, name: true, flag: true, realmId: true } },
          target: { select: { id: true, name: true, flag: true } },
        },
        orderBy: { createdAt: "desc" },
      });

      // A proposal is between its two nations until it takes effect; everyone else sees what was enacted.
      const played = await countriesWithWriteAccess(
        ctx,
        found.flatMap((a) => [a.initiatorId, a.targetId])
      );
      const actions = found.filter(
        (a) => wasEnacted(a) || played.has(a.initiatorId) || played.has(a.targetId)
      );

      // A hostile action in force ends with its effect window on its initiator's realm clock (or when its
      // initiator lifts it).
      const clocks = await clocksForRealms(
        ctx.db,
        actions.map((a) => a.initiator?.realmId)
      );
      return actions.map((a) => ({
        ...a,
        expiresAt:
          a.status === "active" && !COOPERATIVE_FP.has(a.actionType)
            ? hostileActionExpiresAt(a.createdAt, pickClock(clocks, a.initiator?.realmId))
            : null,
      }));
    }),

  // Propose / enact a foreign policy action
  proposeForeignPolicyAction: rateLimitedMutationProcedure
    .input(
      z.object({
        targetId: z.string(),
        actionType: z.enum(["embargo", "sanction", "free_trade", "military_alliance", "blockade"]),
        severity: z.enum(["light", "moderate", "severe"]).optional().default("moderate"),
        reason: z.string().max(5_000).optional(),
        description: z.string().max(5_000).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!ctx.user?.countryId) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "You must be associated with a country to propose foreign policy actions.",
        });
      }

      return openForeignPolicyAction(ctx.db as PrismaClient, {
        initiatorId: ctx.user.countryId,
        ...input,
      });
    }),

  // The target reviews incoming cooperative proposals (free trade, alliance, summit).
  getForeignPolicyProposals: protectedProcedure
    .input(z.object({ countryId: z.string() }))
    .query(async ({ ctx, input }) => {
      await assertCountryWriteAccess(ctx, input.countryId);
      await expireStaleDiplomaticProposals(ctx.db, { countryId: input.countryId });
      const proposals = await ctx.db.foreignPolicyAction.findMany({
        where: {
          targetId: input.countryId,
          status: PROPOSAL_STATUS.pending,
          createdAt: { gte: proposalExpiryCutoff() },
        },
        orderBy: { createdAt: "desc" },
        include: { initiator: { select: { id: true, name: true, flag: true } } },
      });
      return proposals.map((p) => ({ ...p, expiresAt: proposalExpiresAt(p.createdAt) }));
    }),

  // The proposer's view of its own pending cooperative proposals.
  getOutgoingForeignPolicyProposals: protectedProcedure
    .input(z.object({ countryId: z.string() }))
    .query(async ({ ctx, input }) => {
      await assertCountryWriteAccess(ctx, input.countryId);
      await expireStaleDiplomaticProposals(ctx.db, { countryId: input.countryId });
      const proposals = await ctx.db.foreignPolicyAction.findMany({
        where: {
          initiatorId: input.countryId,
          status: PROPOSAL_STATUS.pending,
          actionType: { in: [...COOPERATIVE_FP_TYPES] },
          createdAt: { gte: proposalExpiryCutoff() },
        },
        orderBy: { createdAt: "desc" },
        include: { target: { select: { id: true, name: true, flag: true } } },
      });
      return proposals.map((p) => ({ ...p, expiresAt: proposalExpiresAt(p.createdAt) }));
    }),

  // The proposer withdraws a pending cooperative proposal before it is answered.
  withdrawForeignPolicyProposal: rateLimitedMutationProcedure
    .input(z.object({ actionId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const action = await ctx.db.foreignPolicyAction.findUnique({
        where: { id: input.actionId },
        select: { id: true, initiatorId: true, status: true, createdAt: true },
      });
      if (!action) throw new TRPCError({ code: "NOT_FOUND", message: "Proposal not found." });
      await assertCountryWriteAccess(ctx, action.initiatorId);
      if (action.status !== PROPOSAL_STATUS.pending) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Proposal is no longer pending." });
      }
      if (isProposalExpired(action.createdAt)) {
        await rejectExpiredProposal(ctx.db as PrismaClient, action);
      }
      const withdrawn = await ctx.db.foreignPolicyAction.updateMany({
        where: { id: action.id, status: PROPOSAL_STATUS.pending },
        data: { status: PROPOSAL_STATUS.withdrawn },
      });
      if (withdrawn.count === 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Proposal is no longer pending." });
      }
      return { status: PROPOSAL_STATUS.withdrawn };
    }),

  // The initiator lifts a hostile action in force: its effects unwind from now on and it can be imposed again.
  liftForeignPolicyAction: rateLimitedMutationProcedure
    .input(z.object({ actionId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const action = await ctx.db.foreignPolicyAction.findUnique({
        where: { id: input.actionId },
        select: { id: true, initiatorId: true, actionType: true, status: true },
      });
      if (!action) throw new TRPCError({ code: "NOT_FOUND", message: "Action not found." });
      await assertCountryWriteAccess(ctx, action.initiatorId);
      if (COOPERATIVE_FP.has(action.actionType)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Only sanctions, embargoes and blockades can be lifted.",
        });
      }
      const lifted =
        action.status === "active" &&
        (await endForeignPolicyAction(ctx.db as PrismaClient, action.id, "lifted"));
      if (!lifted) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "This action is no longer in force." });
      }
      return { status: "lifted" as const };
    }),

  // Foreign consent: the target's owner accepts (enact the stored effects) or declines.
  respondToForeignPolicyProposal: rateLimitedMutationProcedure
    .input(z.object({ actionId: z.string(), choice: z.enum(["accept", "decline"]) }))
    .mutation(async ({ ctx, input }) => {
      const action = await ctx.db.foreignPolicyAction.findUnique({
        where: { id: input.actionId },
        select: {
          id: true,
          initiatorId: true,
          targetId: true,
          actionType: true,
          status: true,
          createdAt: true,
          target: { select: { name: true } },
        },
      });
      if (!action) throw new TRPCError({ code: "NOT_FOUND", message: "Proposal not found." });
      await assertCountryWriteAccess(ctx, action.targetId);
      if (action.status !== "proposed") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Proposal is no longer pending." });
      }
      if (isProposalExpired(action.createdAt)) {
        await rejectExpiredProposal(ctx.db as PrismaClient, action);
      }
      const label = FP_LABELS[action.actionType] ?? action.actionType;

      if (input.choice === "decline") {
        const declined = await ctx.db.foreignPolicyAction.updateMany({
          where: { id: action.id, status: "proposed" },
          data: { status: "declined" },
        });
        if (declined.count === 0) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Proposal is no longer pending." });
        }
        await notifyCountryOwners(ctx.db, [action.initiatorId], {
          title: "Proposal Declined",
          message: `${action.target.name} declined your ${label} proposal.`,
          type: "warning",
          metadata: { foreignPolicyActionId: action.id, actionType: action.actionType },
        });
        return { status: "declined" as const };
      }

      // Accept: enact the stored effects (declining stays open across realms, so an old proposal can be turned down).
      await assertSameRealm(ctx.db, action.initiatorId, action.targetId);
      // A summit has no economic effects to enact: agreeing schedules it and warms relations.
      if (action.actionType === SUMMIT_TYPE) return acceptSummit(ctx.db as PrismaClient, action.id);
      const enacted = await enactForeignPolicyEffects(
        ctx.db as PrismaClient,
        action.id,
        "proposed"
      );
      if (!enacted || enacted.status !== "active") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Proposal is no longer pending." });
      }
      await notifyCountryOwners(ctx.db, [action.initiatorId], {
        title: "Proposal Accepted",
        message: `${action.target.name} accepted your ${label} proposal. It is now in effect.`,
        type: "success",
        priority: "high",
        metadata: { foreignPolicyActionId: action.id, actionType: action.actionType },
      });
      return { status: "active" as const, action: enacted };
    }),
});
