/**
 * Realm-owned border-crossing rivers, lakes, and routes (Batch 3).
 * Edited by realm map admins only (`editableMapRealmId`); players keep their nation's own features.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import type { LineString, MultiPolygon, Polygon } from "geojson";
import {
  createTRPCRouter,
  protectedProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { editableMapRealmId, realmScopeInput } from "~/server/api/trpc/realm-scope";
import {
  createRealmLake,
  createRealmRiver,
  createRealmRoute,
  deleteRealmLake,
  deleteRealmRiver,
  deleteRealmRoute,
  listRealmWaterAndRoutes,
} from "~/server/modules/maps/realm-water-routes";

const positionSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const lineStringSchema = z.object({
  type: z.literal("LineString"),
  coordinates: z.array(positionSchema).min(2),
});
const ringSchema = z.array(positionSchema).min(4);
const polygonSchema = z.union([
  z.object({ type: z.literal("Polygon"), coordinates: z.array(ringSchema).min(1) }),
  z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(z.array(ringSchema).min(1)).min(1) }),
]);

const ROUTE_TYPES = ["rail", "highway", "road", "shipping_lane", "air_corridor", "canal"] as const;

export const geoFeaturesRealmHydrologyRouter = createTRPCRouter({
  listRealmWaterAndRoutes: protectedProcedure
    .input(realmScopeInput.optional())
    .query(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input?.realm);
      return listRealmWaterAndRoutes(ctx.db, realmId);
    }),

  createRealmRiver: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        name: z.string().trim().min(1).max(120),
        geometry: lineStringSchema,
        wikiPageTitle: z.string().max(200).nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input.realm);
      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      return createRealmRiver(ctx.db, realmId, userId, {
        name: input.name,
        geometry: input.geometry as LineString,
        wikiPageTitle: input.wikiPageTitle,
      });
    }),

  deleteRealmRiver: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, riverId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input.realm);
      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const ok = await deleteRealmRiver(ctx.db, realmId, input.riverId, userId);
      if (!ok) throw new TRPCError({ code: "NOT_FOUND", message: "Realm river not found" });
      return { deleted: true };
    }),

  createRealmLake: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        name: z.string().trim().min(1).max(120),
        geometry: polygonSchema,
        wikiPageTitle: z.string().max(200).nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input.realm);
      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      return createRealmLake(ctx.db, realmId, userId, {
        name: input.name,
        geometry: input.geometry as Polygon | MultiPolygon,
        wikiPageTitle: input.wikiPageTitle,
      });
    }),

  deleteRealmLake: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, lakeId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input.realm);
      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const ok = await deleteRealmLake(ctx.db, realmId, input.lakeId, userId);
      if (!ok) throw new TRPCError({ code: "NOT_FOUND", message: "Realm lake not found" });
      return { deleted: true };
    }),

  createRealmRoute: rateLimitedMutationProcedure
    .input(
      z.object({
        ...realmScopeInput.shape,
        name: z.string().trim().min(1).max(120),
        routeType: z.enum(ROUTE_TYPES),
        geometry: lineStringSchema,
      })
    )
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input.realm);
      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      return createRealmRoute(ctx.db, realmId, userId, {
        name: input.name,
        routeType: input.routeType,
        geometry: input.geometry as LineString,
      });
    }),

  deleteRealmRoute: rateLimitedMutationProcedure
    .input(z.object({ ...realmScopeInput.shape, routeId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const realmId = await editableMapRealmId(ctx, input.realm);
      const userId = ctx.auth?.userId ?? ctx.user?.clerkUserId ?? "system";
      const ok = await deleteRealmRoute(ctx.db, realmId, input.routeId, userId);
      if (!ok) throw new TRPCError({ code: "NOT_FOUND", message: "Realm route not found" });
      return { deleted: true };
    }),
});
