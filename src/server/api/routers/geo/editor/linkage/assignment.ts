import { z } from "zod";
import {
  createTRPCRouter,
  protectedProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { editableMapRealmId, realmScopeInput } from "~/server/api/trpc/realm-scope";
import { isSiteAdmin, type RealmActor } from "~/server/modules/realms";
import { RealmRegionError } from "~/server/modules/realms/realms.region";
import { renameGeneratedSlot } from "~/server/modules/realms/realms.slot-rename";
import { createNationFromShape } from "~/server/modules/realms/realms.shape-nation";
import { invalidateCache } from "~/lib/cache";
import { withMapChange } from "~/server/modules/maps/map-change-log";
import { TRPCError } from "@trpc/server";
import { broadcastMapUpdate } from "~/lib/maps/map-update-bus";
import {
  isDraftRealm,
  resolveSourceRealmIdForDraft,
} from "~/server/modules/maps/map-draft-guard";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { normalizeFeatureWikiUpdate } from "~/lib/maps/wiki-link-fields";
import { wikiSourceSchema } from "~/lib/wiki-os/wiki-source-availability";
import { assertCountryInFeatureRealm } from "~/server/shared/realm-link-guard";
import { assertFound, requirePoliticalLayer } from "../../core/shared";

const propertyScalar = z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]);
/** A property value: a scalar or a list of scalars (map imports write `sourceKeys: string[]`). */
const propertyLeaf = z.union([propertyScalar, z.array(propertyScalar).max(200)]);

function regionError(error: Error): never {
  if (error instanceof RealmRegionError)
    throw new TRPCError({ code: error.code, message: error.message });
  throw error;
}

export const geoEditorLinkageAssignmentRouter = createTRPCRouter({
  /**
   * Link a map feature to a Country record (site admins, or the realm's founder and map officers).
   */
  assignCountryGeometry: rateLimitedMutationProcedure
    .input(
      z.object({
        featureId: z.string(),
        countryId: z.string(),
        ...realmScopeInput.shape,
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Verify feature exists (featureId is unique only within a realm)
      const realmId = await editableMapRealmId(ctx, input.realm);
      const mapLayer = await requirePoliticalLayer(ctx.db, input.featureId, realmId);

      // Verify the country exists and belongs to the feature's realm (or its source realm for drafts)
      const [inDraft, effectiveRealmId] = await Promise.all([
        isDraftRealm(ctx.db, realmId),
        resolveSourceRealmIdForDraft(ctx.db, realmId),
      ]);
      const country = await assertCountryInFeatureRealm(ctx.db, input.countryId, effectiveRealmId);

      // Update map layer with country link
      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      await withMapChange(
        ctx.db,
        {
          realmId,
          userId,
          countryId: input.countryId,
          kind: "link",
          summary: `Linked shape ${mapLayer.displayName ?? input.featureId} to ${country.name}`,
        },
        [{ table: "MapLayer", id: mapLayer.id }],
        async () => ({
          result: await ctx.db.mapLayer.update({
            where: { id: mapLayer.id },
            data: { countryId: input.countryId },
          }),
        })
      );

      // Update country with geometry + area on live realms only (deferred until publish in drafts).
      try {
        if (!inDraft) {
          await syncCountryGeometryFromMapLayer(ctx.db, input.countryId);
        }
      } finally {
        await invalidateRealmMap(ctx.db, realmId);
      }
      broadcastMapUpdate("linkage", input.countryId, realmId);

      return {
        featureId: input.featureId,
        countryId: input.countryId,
        countryName: country.name,
      };
    }),

  /**
   * Unlink a map feature from a Country record (site admins, the realm's founder and map officers).
   */
  unlinkCountryGeometry: rateLimitedMutationProcedure
    .input(z.object({ featureId: z.string(), ...realmScopeInput.shape }))
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input.realm);
      if (await isDraftRealm(ctx.db, realmId)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Publish the draft before creating a live nation record from a draft shape",
        });
      }
      const mapLayer = await requirePoliticalLayer(ctx.db, input.featureId, realmId);

      const previousCountryId = mapLayer.countryId;

      await withMapChange(
        ctx.db,
        {
          realmId,
          userId: ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system",
          countryId: previousCountryId,
          kind: "link",
          summary: `Unlinked shape ${mapLayer.displayName ?? input.featureId}`,
        },
        [{ table: "MapLayer", id: mapLayer.id }],
        async () => ({
          result: await ctx.db.mapLayer.update({
            where: { id: mapLayer.id },
            data: { countryId: null },
          }),
        })
      );

      const inDraft = await isDraftRealm(ctx.db, realmId);
      // Clear geometry + area from country on live realms only (deferred until publish in drafts).
      try {
        if (!inDraft && previousCountryId) {
          await syncCountryGeometryFromMapLayer(ctx.db, previousCountryId);
        }
      } finally {
        await invalidateRealmMap(ctx.db, realmId);
      }
      broadcastMapUpdate("linkage", previousCountryId ?? undefined, realmId);

      return { featureId: input.featureId, previousCountryId };
    }),

  /**
   * All details of a map feature (site admins, the realm's founder and map officers).
   */
  getFeatureDetails: protectedProcedure
    .input(z.object({ featureId: z.string(), ...realmScopeInput.shape }))
    .query(async ({ ctx, input }) => {
      const feature = assertFound(
        await ctx.db.mapLayer.findFirst({
          where: {
            layerType: "political",
            featureId: input.featureId,
            isActive: true,
            realmId: await editableMapRealmId(ctx, input.realm),
          },
          include: {
            country: {
              select: {
                id: true,
                name: true,
                wikiPageTitle: true,
                wikiSource: true,
              },
            },
          },
        }),
        `Feature not found: ${input.featureId}`
      );
      return {
        id: feature.id,
        featureId: feature.featureId,
        displayName: feature.displayName,
        countryId: feature.countryId,
        areaSqKm: feature.areaSqKm,
        centroid: feature.centroid,
        boundingBox: feature.boundingBox,
        properties: feature.properties,
        wikiPageTitle: feature.country?.wikiPageTitle ?? null,
        wikiSource: feature.country?.wikiSource ?? null,
        countryName: feature.country?.name ?? null,
      };
    }),

  /**
   * Update properties (displayName, countryId, properties, wikiPageTitle) of a map feature. Renaming the
   * linked nation (and its wiki page) is for site admins only: realm map editors rename the region.
   */
  updateFeatureProperties: rateLimitedMutationProcedure
    .input(
      z.object({
        featureId: z.string(),
        displayName: z.string().trim().max(200).optional(),
        countryId: z.string().nullable().optional(),
        properties: z
          .record(
            z.string().max(64),
            z.union([propertyLeaf, z.record(z.string().max(64), propertyLeaf)])
          )
          .refine((p) => Object.keys(p).length <= 50, "At most 50 properties")
          .refine((p) => JSON.stringify(p).length <= 20_000, "Properties are too large")
          .optional(),
        wikiPageTitle: z.string().max(255).nullable().optional(),
        wikiSource: wikiSourceSchema.nullish(),
        ...realmScopeInput.shape,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input.realm);
      if (await isDraftRealm(ctx.db, realmId)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Publish the draft before creating a live nation record from a draft shape",
        });
      }
      const renamesNation = !!ctx.user && isSiteAdmin(ctx.user as RealmActor);
      const feature = assertFound(
        await ctx.db.mapLayer.findFirst({
          where: { layerType: "political", featureId: input.featureId, isActive: true, realmId },
        }),
        `Feature not found: ${input.featureId}`
      );
      // A new link (and the rename/wiki/sync writes that follow it) must stay inside the feature's realm
      const [inDraft, effectiveRealmId] = await Promise.all([
        isDraftRealm(ctx.db, realmId),
        resolveSourceRealmIdForDraft(ctx.db, realmId),
      ]);
      await assertCountryInFeatureRealm(ctx.db, input.countryId, effectiveRealmId);

      const updateData: any = {};
      if (input.displayName !== undefined) {
        updateData.displayName = input.displayName;
      }
      if (input.countryId !== undefined) {
        updateData.countryId = input.countryId;
      }
      if (input.properties !== undefined) {
        updateData.properties = input.properties;
      }

      const targetCountryId = input.countryId !== undefined ? input.countryId : feature.countryId;
      const newName = input.displayName !== feature.displayName ? input.displayName : undefined;

      // A generated slot is its country: the nation is renamed first and in the same transaction, so a refused
      // name (taken) leaves the region as it was. In a draft realm, live country mutations are deferred until publish.
      const { result: slotRenamed } = await withMapChange(
        ctx.db,
        {
          realmId,
          userId: ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system",
          countryId: targetCountryId ?? null,
          kind: "link",
          summary: newName
            ? `Renamed shape ${newName}`
            : `Edited shape ${feature.displayName ?? input.featureId}`,
        },
        [{ table: "MapLayer", id: feature.id }],
        () =>
          ctx.db.$transaction(async (tx) => {
            const followed = inDraft
              ? false
              : await renameGeneratedSlot(tx, realmId, targetCountryId, newName);
            await tx.mapLayer.update({ where: { id: feature.id }, data: updateData });
            return { result: followed };
          })
      ).catch(regionError);
      if (slotRenamed) await invalidateCache(["countries."]).catch(() => undefined);

      // The region is stored: the map version moves even if a nation write or sync below fails
      try {
        // Update Country name and slug if displayName is changed and country is linked (live realms only)
        if (!inDraft && renamesNation && targetCountryId && newName !== undefined && !slotRenamed) {
          const slug = newName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "");
          await ctx.db.country.update({
            where: { id: targetCountryId },
            data: {
              name: newName,
              slug,
            },
          });
        }

        // Update wikiPageTitle / wikiSource on Country if linked (live realms only)
        if (
          !inDraft &&
          renamesNation &&
          targetCountryId &&
          (input.wikiPageTitle !== undefined || input.wikiSource !== undefined)
        ) {
          const existingCountry = await ctx.db.country.findUnique({
            where: { id: targetCountryId },
            select: { wikiPageTitle: true, wikiSource: true },
          });
          await ctx.db.country.update({
            where: { id: targetCountryId },
            data: normalizeFeatureWikiUpdate(input, existingCountry),
          });
        }

        if (!inDraft && input.countryId !== undefined) {
          if (feature.countryId) {
            await syncCountryGeometryFromMapLayer(ctx.db, feature.countryId);
          }
          if (input.countryId) {
            await syncCountryGeometryFromMapLayer(ctx.db, input.countryId);
          }
        }
      } finally {
        await invalidateRealmMap(ctx.db, realmId);
      }

      if (input.countryId !== undefined) {
        broadcastMapUpdate("linkage", input.countryId ?? undefined, realmId);
      }

      return { ok: true };
    }),

  /**
   * Create a nation from an unclaimed political shape: site admins, or the realm's founder and map officers in their
   * own realm (audited for site admins).
   */
  createCountryFromShape: rateLimitedMutationProcedure
    .input(z.object({ featureId: z.string(), name: z.string().min(1), ...realmScopeInput.shape }))
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input.realm);
      if (await isDraftRealm(ctx.db, realmId)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Publish the draft before creating a live nation record from a draft shape",
        });
      }
      // The shape the nation is made from is logged; the new nation is not (its id is known only after the write)
      const shape = await ctx.db.mapLayer.findFirst({
        where: { layerType: "political", featureId: input.featureId, isActive: true, realmId },
        select: { id: true },
      });
      const { result: created } = await withMapChange(
        ctx.db,
        {
          realmId,
          userId: ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system",
          kind: "link",
          summary: `Created nation ${input.name} from shape`,
        },
        shape ? [{ table: "MapLayer", id: shape.id }] : [],
        async () => ({
          result: await createNationFromShape(ctx.db, ctx.user as RealmActor, realmId, input),
        })
      ).catch(regionError);
      // The link is stored: the map version moves even if the sync fails
      try {
        await syncCountryGeometryFromMapLayer(ctx.db, created.countryId);
      } finally {
        await invalidateRealmMap(ctx.db, realmId);
      }
      broadcastMapUpdate("linkage", created.countryId, realmId);
      return created;
    }),
});
