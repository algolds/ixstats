/**
 * Sync and control router (Batch 5):
 * - Two-way nation identity sync (name, flag, map colour)
 * - Measured facts (area, coastline, regions, capital, largest cities) & realm `factsSource` setting
 * - Automatic Feature ↔ Wiki article link matching
 * - Whole-map GeoJSON export summary & granular officer power readout
 */
import * as z from "zod";
import { TRPCError } from "@trpc/server";
import {
  createTRPCRouter,
  protectedProcedure,
  publicProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { editableMapRealmId, realmScopeInput, viewerRealmId } from "~/server/api/trpc/realm-scope";
import { isRealmHiddenFrom, realmMapAccess, type RealmActor } from "~/server/modules/realms";
import { canViewMapDraftRealm } from "~/server/modules/realms/realms.context";
import { isRealmImageUrl } from "~/lib/realms/realm-region";
import { MAP_DRAFT_REALM_STATUS } from "~/lib/realms/realm-ids";
import { updateRealmSettings } from "~/server/modules/realms/realm-settings";
import {
  MAP_FACTS_SOURCES,
  realmFactsSource,
  withRealmMapSettings,
} from "~/lib/maps/realm-map-settings";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { isDraftRealm } from "~/server/modules/maps/map-draft-guard";
import { getNationIdentity, syncNationIdentityFromMap } from "~/server/modules/maps/nation-sync";
import {
  computeCountryMeasuredFacts,
  detectRealmFactMismatches,
  syncMeasuredFactsToCountry,
} from "~/server/modules/maps/measured-facts";
import { autoMatchRealmWikiLinks } from "~/server/modules/maps/wiki-link-sync";
import { summarizeWholeRealmExport } from "~/server/modules/maps/whole-map-export";

type EditorCtx = Parameters<typeof editableMapRealmId>[0] & {
  db: import("@prisma/client").PrismaClient;
  headers?: Headers;
  auth?: { userId?: string | null } | null;
  user?: (Partial<RealmActor> & { country?: { realmId?: string | null } | null }) | null;
};

function requireClerkId(ctx: EditorCtx): string {
  const id = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? null;
  if (!id) throw new TRPCError({ code: "UNAUTHORIZED" });
  return id;
}

/** The founder (or a site admin): realm-wide overwrites of player-entered data are theirs alone. */
async function requireFounder(c: EditorCtx, realmId: string, what: string) {
  const actor = c.user?.id && c.user.clerkUserId ? (c.user as RealmActor) : null;
  const access = await realmMapAccess(c.db, actor, realmId);
  if (!access.isFounder)
    throw new TRPCError({ code: "FORBIDDEN", message: `Only the realm founder can ${what}` });
}

/** Measured facts onto every nation of the realm, four at a time (ponytail: 500 nations max, page if a realm grows past it). */
async function syncRealmFacts(
  db: EditorCtx["db"],
  realmId: string,
  force: boolean
): Promise<number> {
  const countries = await db.country.findMany({
    where: { realmId },
    select: { id: true },
    take: 500,
  });
  let next = 0;
  let updated = 0;
  const worker = async () => {
    while (next < countries.length) {
      const res = await syncMeasuredFactsToCountry(db, countries[next++]!.id, { force }).catch(
        () => null
      );
      if (res?.applied) updated += 1;
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return updated;
}

export const geoEditorSyncRouter = createTRPCRouter({
  /** Reads unified nation identity (name, flag, map colour) from the live map & country record. */
  getNationIdentity: protectedProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        featureId: z.string().min(1).optional(),
        countryId: z.string().min(1).optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await viewerRealmId(c, input.realm);
      const actor = c.user?.id && c.user.clerkUserId ? (c.user as RealmActor) : null;
      const [identity, access] = await Promise.all([
        getNationIdentity(ctx.db, realmId, {
          featureId: input.featureId,
          countryId: input.countryId,
        }),
        realmMapAccess(ctx.db, actor, realmId),
      ]);
      if (!identity) return null;
      const isPlayerClaimed = Boolean(identity.ownerUserId);
      const canEditNameAndFlag =
        !isPlayerClaimed ||
        access.isFounder ||
        Boolean(c.user?.id && c.user.id === identity.ownerUserId);
      return {
        featureId: identity.featureId,
        countryId: identity.countryId,
        name: identity.name,
        slug: identity.slug,
        flag: identity.flag,
        fillColor: identity.fillColor,
        canEditNameAndFlag,
      };
    }),

  /** Updates a nation's name, flag, and/or map colour in one source both ways (Country ↔ MapLayer). */
  syncNationIdentity: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        featureId: z.string().min(1),
        name: z.string().trim().min(1).max(100).optional(),
        flag: z
          .string()
          .trim()
          .max(1000)
          .refine((v) => v === "" || isRealmImageUrl(v), {
            message: "Use an https:// image address or uploaded image path.",
          })
          .nullable()
          .optional(),
        fillColor: z
          .string()
          .max(64)
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await editableMapRealmId(c, input.realm);
      const userId = requireClerkId(c);
      const actor = c.user?.id && c.user.clerkUserId ? (c.user as RealmActor) : null;
      const access = await realmMapAccess(ctx.db, actor, realmId);
      try {
        const result = await syncNationIdentityFromMap(
          ctx.db,
          realmId,
          userId,
          {
            featureId: input.featureId,
            name: input.name,
            flag: input.flag,
            fillColor: input.fillColor,
          },
          {
            isFounder: access.isFounder,
            actorUserId: c.user?.id ?? null,
          }
        );
        if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Nation shape not found" });
        return result;
      } catch (err) {
        if (err instanceof TRPCError) throw err;
        const msg = err instanceof Error ? err.message : "Could not sync nation identity";
        const isAuthError = msg.includes("Only the nation's owner");
        throw new TRPCError({
          code: isAuthError ? "FORBIDDEN" : "BAD_REQUEST",
          message: msg,
        });
      }
    }),

  /** Live measured facts for a country (area, coastline, regions, capital, largest cities) for profiles & wiki infoboxes. */
  countryMeasuredFacts: publicProcedure
    .input(z.object({ countryId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const country = await ctx.db.country.findUnique({
        where: { id: input.countryId },
        select: {
          id: true,
          realm: { select: { id: true, status: true, ownerId: true } },
        },
      });
      if (!country) return null;
      const viewer = c.user?.id && c.user.clerkUserId ? (c.user as RealmActor) : null;
      if (country.realm) {
        if (country.realm.status === MAP_DRAFT_REALM_STATUS) {
          const previewToken = c.headers?.get("x-map-preview-token") ?? undefined;
          const ok = await canViewMapDraftRealm(ctx.db, country.realm.id, viewer, previewToken);
          if (!ok) return null;
        } else if (isRealmHiddenFrom(viewer, country.realm)) {
          return null;
        }
      }
      return computeCountryMeasuredFacts(ctx.db, input.countryId);
    }),

  /** Realm sync settings, measured-vs-stated mismatches (Needs attention), and viewer's granular map powers. */
  realmSyncOverview: protectedProcedure
    .input(realmScopeInput.optional())
    .query(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await editableMapRealmId(c, input?.realm);
      const actor = c.user?.id && c.user.clerkUserId ? (c.user as RealmActor) : null;
      const [realm, access, mismatchReport] = await Promise.all([
        ctx.db.realm.findUnique({ where: { id: realmId }, select: { slug: true, name: true } }),
        realmMapAccess(ctx.db, actor, realmId),
        detectRealmFactMismatches(ctx.db, realmId),
      ]);
      return {
        realmId,
        realmSlug: realm?.slug ?? realmId,
        realmName: realm?.name ?? "World map",
        factsSource: mismatchReport.factsSource,
        mismatches: mismatchReport.factsSource === "player" ? mismatchReport.mismatches : [],
        allMismatches: mismatchReport.mismatches,
        canEdit: access.canEdit,
        isFounder: access.isFounder,
        mapPowers: access.mapPowers,
      };
    }),

  /** Sets whether the realm uses "map is the source" or "players state their own" for measured facts. */
  updateRealmFactsSource: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        factsSource: z.enum(MAP_FACTS_SOURCES),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx as EditorCtx, input.realm);
      // Switching to "map" overwrites every nation's stated facts
      await requireFounder(ctx as EditorCtx, realmId, "choose where the realm's facts come from");
      const updated = await updateRealmSettings(ctx.db, realmId, (current) =>
        withRealmMapSettings(current, { factsSource: input.factsSource })
      );
      const nextSource = realmFactsSource(updated);
      if (nextSource === "map") {
        const inDraft = await isDraftRealm(ctx.db, realmId).catch(() => false);
        if (!inDraft) await syncRealmFacts(ctx.db, realmId, false);
      }
      await invalidateRealmMap(ctx.db, realmId, { physical: false });
      return { factsSource: nextSource };
    }),

  /** Applies measured map facts onto one country (or all mapped countries in the realm). */
  applyMeasuredFacts: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        countryId: z.string().min(1).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const c = ctx as EditorCtx;
      const realmId = await editableMapRealmId(c, input.realm);
      const actor = c.user?.id && c.user.clerkUserId ? (c.user as RealmActor) : null;
      const [access, realm] = await Promise.all([
        realmMapAccess(ctx.db, actor, realmId),
        ctx.db.realm.findUnique({ where: { id: realmId }, select: { settings: true } }),
      ]);
      const source = realmFactsSource(realm?.settings);
      if (source === "player" && !access.isFounder) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message:
            "Only the realm founder or a site admin can overwrite player-stated facts in player mode",
        });
      }
      if (input.countryId) {
        const owned = await ctx.db.country.findFirst({
          where: { id: input.countryId, realmId },
          select: { id: true },
        });
        if (!owned) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Country not found in this realm" });
        }
        const res = await syncMeasuredFactsToCountry(ctx.db, owned.id, { force: true });
        return { updated: res.applied ? 1 : 0 };
      }
      return { updated: await syncRealmFacts(ctx.db, realmId, true) };
    }),

  /** Automatically matches Feature ↔ Wiki article links against the WikiOS catalog. */
  autoSyncWikiLinks: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        countryId: z.string().min(1).optional(),
        dryRun: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx as EditorCtx, input.realm);
      // A dry run is a report; writing rewrites players' own wiki links
      if (!input.dryRun)
        await requireFounder(ctx as EditorCtx, realmId, "rewrite the realm's wiki links");
      return autoMatchRealmWikiLinks(ctx.db, realmId, {
        countryId: input.countryId,
        dryRun: input.dryRun ?? false,
      });
    }),

  /** Returns feature counts and the download path for a whole-map GeoJSON export. */
  wholeMapExportSummary: protectedProcedure
    .input(realmScopeInput.optional())
    .query(async ({ ctx, input }) => {
      const realmId = await viewerRealmId(ctx as EditorCtx, input?.realm);
      const res = await summarizeWholeRealmExport(ctx.db, realmId);
      return {
        realmSlug: res.realmSlug,
        filename: res.filename,
        counts: res.counts,
        downloadPath: `/api/map-render/${encodeURIComponent(res.realmSlug)}/export.geojson`,
      };
    }),
});
