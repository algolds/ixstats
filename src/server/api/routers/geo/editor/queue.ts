import * as z from "zod";
import type { MapEditRequest, Prisma, PrismaClient } from "@prisma/client";
import {
  createTRPCRouter,
  adminProcedure,
  protectedProcedure,
  rateLimitedMutationProcedure,
} from "~/server/api/trpc";
import { realmScopeInput } from "~/lib/realms/realm-ids";
import {
  editableMapRealmId,
  requireMapPowerRealmId,
  viewerRealmId,
} from "~/server/api/trpc/realm-scope";
import { realmMapAccess, type RealmActor } from "~/server/modules/realms";
import { realmRadiusKmById } from "~/server/modules/realms/realms.map";
import { syncMeasuredFactsToCountry } from "~/server/modules/maps/measured-facts";
import { isDraftRealm } from "~/server/modules/maps/map-draft-guard";
import { assertRealmEdit } from "~/server/modules/maps/edit-requests";
import {
  nationRealmId,
  withMapChange,
  type LoggedTable,
  type RowRef,
} from "~/server/modules/maps/map-change-log";
import { planCountryRegions, writeRegionChanges } from "~/server/modules/maps/region-fit";
import { polygonalAreaSqKm, scaleAreaToRadius } from "~/lib/maps/planet";
import type { MultiPolygon, Polygon } from "geojson";
import { TRPCError } from "@trpc/server";
import { DEFAULT_REALM_ID } from "~/lib/realms/realm-ids";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { ActivityGenerator } from "~/lib/activity";
import { notifyMapRequestReviewed } from "~/server/modules/maps/request-notifications";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { groundReader } from "~/server/modules/maps/ground-height";
import { lngLatOf } from "~/lib/country-geo/spatial";
import { validateGeometryValid } from "~/lib/maps/geo-validation";

const reviewInput = z.object({
  editId: z.string(),
  reviewNote: z.string().optional(),
});

async function loadPendingEdit(db: PrismaClient, editId: string) {
  const edit = await db.mapEditRequest.findUnique({ where: { id: editId } });
  if (!edit) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Edit request not found" });
  }
  if (edit.status !== "pending") {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Edit already ${edit.status}` });
  }
  return edit;
}

type Proposed = Record<string, unknown>;
/** A request with its realm known (`approveEditRequest`). */
type RealmEdit = MapEditRequest & { realmId: string };

/** Runs the create / update / delete the edit asks for; update and delete need a target. Returns any created RowRef. */
async function applyCrud(
  edit: MapEditRequest,
  handlers: {
    create: () => Promise<RowRef | null>;
    update: (id: string) => Promise<unknown>;
    remove: (id: string) => Promise<unknown>;
  }
): Promise<RowRef[]> {
  if (edit.operation === "create") {
    const created = await handlers.create();
    return created ? [created] : [];
  }
  if (edit.operation === "update" && edit.targetId) await handlers.update(edit.targetId);
  else if (edit.operation === "delete" && edit.targetId) await handlers.remove(edit.targetId);
  return [];
}

/** Area of a map layer in km² scaled to the realm's configured planet radius. */
async function recalculateAreaSqKm(
  db: PrismaClient,
  layerId: string,
  realmId: string,
  geometry: Polygon | MultiPolygon
): Promise<number | null> {
  const radiusKm = await realmRadiusKmById(db, realmId);
  try {
    if (typeof db.$queryRawUnsafe === "function") {
      const rows = await db.$queryRawUnsafe<Array<{ area_sq_km: number }>>(
        `SELECT ST_Area(geom_postgis::geography) / 1000000 as area_sq_km
                 FROM map_layers WHERE id = $1 AND geom_postgis IS NOT NULL`,
        layerId
      );
      if (rows[0]?.area_sq_km != null && Number.isFinite(rows[0].area_sq_km)) {
        return scaleAreaToRadius(rows[0].area_sq_km, radiusKm);
      }
    }
  } catch (areaErr) {
    console.error("[geo.approveEdit] Area recalculation failed:", areaErr);
  }
  const fallback = polygonalAreaSqKm(geometry, radiusKm);
  return fallback > 0 ? fallback : null;
}

/** The Country-side work after an approved border edit's geometry is stored: area, cached outline, history, activity. */
async function recordBorderAdjust(
  db: PrismaClient,
  edit: MapEditRequest,
  layer: { id: string; areaSqKm: number | null },
  realmId: string,
  geometry: Polygon | MultiPolygon,
  actorId: string,
  reviewNote: string | undefined
) {
  const oldAreaSqKm = layer.areaSqKm;
  const newAreaSqKm = await recalculateAreaSqKm(db, layer.id, realmId, geometry);
  if (newAreaSqKm != null) {
    await db.mapLayer.update({ where: { id: layer.id }, data: { areaSqKm: newAreaSqKm } });
  }

  // Sync MapLayer to Country cached columns
  await syncCountryGeometryFromMapLayer(db, edit.countryId);

  if (newAreaSqKm != null) {
    const oldSqMi = oldAreaSqKm ? oldAreaSqKm * 0.386102 : null;
    const newSqMi = newAreaSqKm * 0.386102;
    await db.borderHistory.create({
      data: {
        countryId: edit.countryId,
        geometry: geometry as unknown as Prisma.InputJsonValue,
        changedBy: actorId,
        reason: reviewNote ?? "Border adjustment approved",
        oldAreaSqMi: oldSqMi,
        newAreaSqMi: newSqMi,
        areaDeltaSqMi: newSqMi - (oldSqMi ?? 0),
      },
    });

    const country = await db.country.findUnique({
      where: { id: edit.countryId },
      select: { name: true },
    });
    const deltaKm = newAreaSqKm - (oldAreaSqKm ?? 0);
    const direction = deltaKm >= 0 ? "expanded" : "contracted";
    await ActivityGenerator.createActivity({
      type: "economic",
      category: "game",
      countryId: edit.countryId,
      title: `Border ${direction === "expanded" ? "Expansion" : "Contraction"}: ${country?.name ?? "Unknown"}`,
      description: `${country?.name ?? "A country"} ${direction} by ${Math.abs(deltaKm).toFixed(0)} km². New area: ${newAreaSqKm.toFixed(0)} km².`,
      priority: "medium",
      visibility: "public",
      metadata: { oldArea: oldAreaSqKm, newArea: newAreaSqKm, delta: deltaKm },
    });
  }
}

async function applyBorderAdjust(
  db: PrismaClient,
  edit: RealmEdit,
  proposed: Proposed,
  actorId: string,
  reviewNote: string | undefined,
  claimInTx?: (txDb: PrismaClient) => Promise<void>
) {
  // The feature the edit was filed against, still active on the edit's realm map
  const mapLayer =
    edit.targetId &&
    (await db.mapLayer.findFirst({
      where: {
        id: edit.targetId,
        layerType: "political",
        isActive: true,
        realmId: edit.realmId,
      },
    }));
  if (!mapLayer || !proposed.geometry) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This border edit can no longer be applied: its feature or geometry is missing",
    });
  }
  // Checked again on approval (it was checked when filed): the stored edit can change before it is reviewed
  await validateGeometryValid(db, proposed.geometry as Record<string, unknown>);

  // The nation's regions follow the approved outline, as they do when a map editor saves a border
  const outline = proposed.geometry as Polygon | MultiPolygon;
  const previous = mapLayer.geometry as unknown as Polygon | MultiPolygon | null;
  const { calculateCentroid, calculateBBox } = await import("~/lib/maps/border-editor");
  const centroid = calculateCentroid(outline);
  const boundingBox = calculateBBox(outline);
  const hasFiniteBounds = boundingBox.every(Number.isFinite) && centroid.every(Number.isFinite);
  const regionPlan = await planCountryRegions(db, edit.countryId, outline, previous);
  const targetRealmId = mapLayer.realmId ?? DEFAULT_REALM_ID;
  const radiusKm = await realmRadiusKmById(db, targetRealmId);
  const areaOf = (geom: Polygon | MultiPolygon) => polygonalAreaSqKm(geom, radiusKm);

  const writeBorder = async (txDb: PrismaClient) => {
    if (claimInTx) await claimInTx(txDb);
    await txDb.mapLayer.update({
      where: { id: mapLayer.id },
      data: {
        geometry: outline as unknown as Prisma.InputJsonValue,
        ...(hasFiniteBounds
          ? {
              centroid: centroid as unknown as Prisma.InputJsonValue,
              boundingBox: boundingBox as unknown as Prisma.InputJsonValue,
            }
          : {}),
      },
    });
    await writeRegionChanges(txDb, regionPlan, areaOf);
  };

  if (typeof db.$transaction === "function") {
    await db.$transaction(async (tx) => writeBorder(tx as unknown as PrismaClient));
  } else {
    await writeBorder(db);
  }

  // The geometry is stored: the map version moves even if a step after it fails (a NULL realm is Ixnay's)
  const inDraft = await isDraftRealm(db, targetRealmId).catch(() => false);
  try {
    if (!inDraft) {
      await recordBorderAdjust(db, edit, mapLayer, targetRealmId, outline, actorId, reviewNote);
    }
  } finally {
    await invalidateRealmMap(db, targetRealmId, { physical: false });
  }
}

async function assertTargetOwnedByCountry(
  findFirst:
    | ((args: {
        where: { id: string; countryId: string };
        select: { id: true };
      }) => Promise<unknown>)
    | undefined,
  id: string,
  countryId: string,
  label: string
) {
  if (typeof findFirst !== "function") return;
  const owned = await findFirst({ where: { id, countryId }, select: { id: true } });
  if (!owned) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `${label} does not belong to the requested country`,
    });
  }
}

function applySubdivisionEdit(db: PrismaClient, edit: MapEditRequest, p: Proposed) {
  return applyCrud(edit, {
    create: async () => {
      const created = await db.subdivision.create({
        data: {
          name: p.name as string,
          countryId: edit.countryId,
          type: (p.type as string) ?? "province",
          level: (p.level as number) ?? 1,
          geometry: p.geometry as Prisma.InputJsonValue,
          status: "approved",
          submittedBy: edit.userId ?? "system",
        },
      });
      return created?.id ? { table: "Subdivision" as const, id: created.id } : null;
    },
    update: async (id) => {
      await assertTargetOwnedByCountry(
        db.subdivision.findFirst?.bind(db.subdivision),
        id,
        edit.countryId,
        "Subdivision"
      );
      return db.subdivision.update({
        where: { id },
        data: {
          name: p.name as string | undefined,
          type: p.type as string | undefined,
          geometry: p.geometry as Prisma.InputJsonValue | undefined,
        },
      });
    },
    remove: async (id) => {
      await assertTargetOwnedByCountry(
        db.subdivision.findFirst?.bind(db.subdivision),
        id,
        edit.countryId,
        "Subdivision"
      );
      return db.subdivision.delete({ where: { id } });
    },
  });
}

/** A queued new city's height; undefined for any other city edit or one without a place. */
async function newCityElevation(db: PrismaClient, edit: RealmEdit, p: Proposed) {
  if (edit.operation !== "create" || !p.coordinates) return undefined;
  const heightAt = groundReader(db, edit.realmId);
  return heightAt(lngLatOf(p.coordinates as [number, number]));
}

function applyCityEdit(
  db: PrismaClient,
  edit: MapEditRequest,
  p: Proposed,
  elevation: number | null | undefined
) {
  const fields = {
    name: p.name as string | undefined,
    coordinates: p.coordinates as Prisma.InputJsonValue,
    population: p.population as number | undefined,
    isNationalCapital: p.isNationalCapital as boolean | undefined,
  };
  return applyCrud(edit, {
    create: async () => {
      const created = await db.city.create({
        data: {
          ...fields,
          elevation,
          name: p.name as string,
          countryId: edit.countryId,
          type: (p.cityType as string) ?? "city",
          status: "approved",
          submittedBy: edit.userId ?? "system",
        },
      });
      return created?.id ? { table: "City" as const, id: created.id } : null;
    },
    update: async (id) => {
      await assertTargetOwnedByCountry(
        db.city.findFirst?.bind(db.city),
        id,
        edit.countryId,
        "City"
      );
      return db.city.update({ where: { id }, data: fields });
    },
    remove: async (id) => {
      await assertTargetOwnedByCountry(
        db.city.findFirst?.bind(db.city),
        id,
        edit.countryId,
        "City"
      );
      return db.city.delete({ where: { id } });
    },
  });
}

async function announceNewPoi(
  db: PrismaClient,
  countryId: string,
  poi: { id: string; name: string; category: string; description: string | null }
) {
  try {
    const country = await db.country.findUnique({
      where: { id: countryId },
      select: { name: true },
    });
    await ActivityGenerator.createActivity({
      type: "meta",
      category: "game",
      countryId,
      title: `New Point of Interest: ${poi.name}`,
      description: `${country?.name ?? "A country"} added a new point of interest: ${poi.name} (${poi.category}).`,
      priority: "low",
      visibility: "public",
      metadata: {
        poiId: poi.id,
        poiName: poi.name,
        category: poi.category,
        description: poi.description,
      },
    });
  } catch (e) {
    console.error("[geo.approveEdit] Failed to create activity for POI:", e);
  }
}

function applyPoiEdit(db: PrismaClient, edit: MapEditRequest, p: Proposed) {
  const fields = {
    name: p.name as string | undefined,
    category: p.category as string | undefined,
    coordinates: p.coordinates as Prisma.InputJsonValue,
    description: p.description as string | undefined,
  };
  return applyCrud(edit, {
    create: async () => {
      const poi = await db.pointOfInterest.create({
        data: {
          ...fields,
          name: p.name as string,
          countryId: edit.countryId,
          category: (p.category as string) ?? "landmark",
          status: "approved",
          submittedBy: edit.userId ?? "system",
        },
      });
      if (poi) await announceNewPoi(db, edit.countryId, poi);
      return poi?.id ? { table: "PointOfInterest" as const, id: poi.id } : null;
    },
    update: async (id) => {
      await assertTargetOwnedByCountry(
        db.pointOfInterest.findFirst?.bind(db.pointOfInterest),
        id,
        edit.countryId,
        "Point of interest"
      );
      return db.pointOfInterest.update({ where: { id }, data: fields });
    },
    remove: async (id) => {
      await assertTargetOwnedByCountry(
        db.pointOfInterest.findFirst?.bind(db.pointOfInterest),
        id,
        edit.countryId,
        "Point of interest"
      );
      return db.pointOfInterest.delete({ where: { id } });
    },
  });
}

/** Atomically claims a pending edit request so concurrent reviews cannot both apply. */
async function claimReview(
  db: PrismaClient,
  input: { editId: string; reviewNote?: string },
  status: "approved" | "rejected",
  reviewerId: string
) {
  if (typeof db.mapEditRequest.updateMany === "function") {
    const claimed = await db.mapEditRequest.updateMany({
      where: { id: input.editId, status: "pending" },
      data: {
        status,
        reviewedBy: reviewerId,
        reviewedAt: new Date(),
        reviewNote: input.reviewNote ?? null,
      },
    });
    if (claimed.count === 0) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `Edit already reviewed` });
    }
  }
}

/** Marks a pending edit request approved or rejected. */
function recordReview(
  db: PrismaClient,
  input: { editId: string; reviewNote?: string },
  status: "approved" | "rejected",
  reviewerId: string
) {
  return db.mapEditRequest.update({
    where: { id: input.editId },
    data: {
      status,
      reviewedBy: reviewerId,
      reviewedAt: new Date(),
      reviewNote: input.reviewNote ?? null,
    },
  });
}

/** Applies and approves a pending request (site admins and a realm's map editors share this path). */
async function approveEditRequest(
  db: PrismaClient,
  input: { editId: string; reviewNote?: string },
  reviewerId: string
) {
  const pending = await loadPendingEdit(db, input.editId);
  // A request from before realms names none: it belongs to its nation's
  const realmId = pending.realmId ?? (await nationRealmId(db, pending.countryId));
  const edit = { ...pending, realmId };
  const table = LOGGED_TABLES[edit.editType];
  await withMapChange(
    db,
    {
      realmId,
      userId: reviewerId,
      countryId: edit.countryId,
      kind: "request-approved",
      summary: `Approved a ${edit.editType.replace("_", " ")} request`,
    },
    [
      ...(table && edit.targetId ? [{ table, id: edit.targetId }] : []),
      ...(await regionsTouched(db, edit)),
    ],
    async () => {
      const created = await applyApproval(db, edit, input, reviewerId);
      return { result: undefined, created };
    }
  );
  if (typeof db.mapEditRequest.updateMany !== "function") {
    await recordReview(db, input, "approved", reviewerId);
  }
  // Regions, cities and places are in the map's markers and detail, keyed by the map version (a border moves it itself)
  if (table && edit.editType !== "border_adjust") {
    await invalidateRealmMap(db, realmId, { physical: false });
  }
  if (
    edit.countryId &&
    (edit.editType === "border_adjust" ||
      edit.editType === "subdivision" ||
      edit.editType === "city")
  ) {
    const inDraft = await isDraftRealm(db, realmId).catch(() => false);
    if (!inDraft) {
      await syncMeasuredFactsToCountry(db, edit.countryId).catch(() => undefined);
    }
  }
  await notifyMapRequestReviewed(db, edit, "approved", input.reviewNote);
  return { id: input.editId, status: "approved" as const };
}

/** An approved border also refits the nation's regions, so they are logged with it. */
async function regionsTouched(db: PrismaClient, edit: MapEditRequest) {
  if (edit.editType !== "border_adjust") return [];
  const rows = await db.subdivision.findMany({
    where: { countryId: edit.countryId, status: "approved" },
    select: { id: true },
  });
  return rows.map((r) => ({ table: "Subdivision" as const, id: r.id }));
}

/** The rows an approved request changes, by its type (created rows are not known in advance and are not logged). */
const LOGGED_TABLES: Partial<Record<string, LoggedTable>> = {
  border_adjust: "MapLayer",
  subdivision: "Subdivision",
  city: "City",
  poi: "PointOfInterest",
};

async function applyApproval(
  db: PrismaClient,
  edit: RealmEdit,
  input: { editId: string; reviewNote?: string },
  reviewerId: string
): Promise<RowRef[]> {
  const proposed = edit.proposedData as Proposed;
  const runAtomic = async (work: (txDb: PrismaClient) => Promise<RowRef[]>): Promise<RowRef[]> => {
    if (typeof db.$transaction === "function") {
      return db.$transaction(async (tx) => {
        const txDb = tx as unknown as PrismaClient;
        await claimReview(txDb, input, "approved", reviewerId);
        return work(txDb);
      });
    }
    await claimReview(db, input, "approved", reviewerId);
    return work(db);
  };

  if (edit.editType === "border_adjust" && edit.operation === "update") {
    await applyBorderAdjust(db, edit, proposed, reviewerId ?? "system", input.reviewNote, (txDb) =>
      claimReview(txDb, input, "approved", reviewerId)
    );
    return [];
  }
  if (edit.editType === "subdivision") {
    return runAtomic((txDb) => applySubdivisionEdit(txDb, edit, proposed));
  }
  if (edit.editType === "city") {
    // Read before the transaction, where a failed raw query would abort it and block the approval
    const elevation = await newCityElevation(db, edit, proposed);
    return runAtomic((txDb) => applyCityEdit(txDb, edit, proposed, elevation));
  }
  if (edit.editType === "poi") {
    return runAtomic((txDb) => applyPoiEdit(txDb, edit, proposed));
  }
  await claimReview(db, input, "approved", reviewerId);
  return [];
}

/** Rejects a pending request. */
async function rejectEditRequest(
  db: PrismaClient,
  input: { editId: string; reviewNote?: string },
  reviewerId: string
) {
  const edit = await loadPendingEdit(db, input.editId);
  if (typeof db.mapEditRequest.updateMany === "function") {
    await claimReview(db, input, "rejected", reviewerId);
  } else {
    await recordReview(db, input, "rejected", reviewerId);
  }
  await notifyMapRequestReviewed(db, edit, "rejected", input.reviewNote);
  return { id: input.editId, status: "rejected" as const };
}

export const geoEditorQueueRouter = createTRPCRouter({
  /**
   * Admin: Get the edit queue (pending map edit requests).
   */
  getEditQueue: adminProcedure
    .input(
      z
        .object({
          status: z.enum(["pending", "approved", "rejected"]).optional(),
          limit: z.number().int().min(1).max(100).optional(),
          offset: z.number().int().min(0).optional(),
        })
        .optional()
    )
    .query(async ({ ctx, input }) => {
      const status = input?.status ?? "pending";
      const limit = input?.limit ?? 50;
      const offset = input?.offset ?? 0;

      const [edits, total] = await Promise.all([
        ctx.db.mapEditRequest.findMany({
          where: { status },
          include: {
            country: { select: { id: true, name: true, flag: true } },
          },
          orderBy: { createdAt: "desc" },
          take: limit,
          skip: offset,
        }),
        ctx.db.mapEditRequest.count({ where: { status } }),
      ]);

      return {
        edits: edits.map((e) => ({
          id: e.id,
          countryId: e.countryId,
          countryName: e.country.name,
          countryFlag: e.country?.flag ?? null,
          userId: e.userId,
          editType: e.editType,
          targetId: e.targetId,
          operation: e.operation,
          proposedData: e.proposedData,
          currentData: e.currentData,
          status: e.status,
          reviewedBy: e.reviewedBy,
          reviewedAt: e.reviewedAt,
          reviewNote: e.reviewNote,
          createdAt: e.createdAt,
        })),
        total,
        hasMore: offset + limit < total,
      };
    }),

  /**
   * Admin: Approve a map edit request.
   */
  approveEdit: adminProcedure
    .input(reviewInput)
    .mutation(({ ctx, input }) => approveEditRequest(ctx.db, input, ctx.user.clerkUserId)),

  /**
   * Admin: Reject a map edit request.
   */
  rejectEdit: adminProcedure
    .input(reviewInput)
    .mutation(({ ctx, input }) => rejectEditRequest(ctx.db, input, ctx.user.clerkUserId)),

  /** A realm's map editors (or officers with `map_approve`): pending requests, newest first. */
  realmEditQueue: protectedProcedure.input(realmScopeInput).query(async ({ ctx, input }) => {
    const c = ctx as Parameters<typeof editableMapRealmId>[0] & {
      user?: Partial<RealmActor> | null;
    };
    const realmId = await viewerRealmId(c, input.realm);
    const actor = c.user?.id && c.user.clerkUserId ? (c.user as RealmActor) : null;
    const access = await realmMapAccess(ctx.db, actor, realmId);
    if (!access.canEdit && !access.mapPowers?.map_approve) {
      throw new TRPCError({
        code: actor ? "FORBIDDEN" : "UNAUTHORIZED",
        message: access.reason ?? "You don't edit this realm's map",
      });
    }
    const edits = await ctx.db.mapEditRequest.findMany({
      where: { realmId, status: "pending" },
      include: { country: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return edits.map((e) => ({
      id: e.id,
      countryId: e.countryId,
      countryName: e.country.name,
      editType: e.editType,
      operation: e.operation,
      targetId: e.targetId,
      proposedData: e.proposedData,
      currentData: e.currentData,
      createdAt: e.createdAt,
    }));
  }),

  /** A realm's map editors approve one of their realm's requests (requires `map_approve` power). */
  realmApproveEdit: rateLimitedMutationProcedure
    .input(reviewInput.extend(realmScopeInput.shape))
    .mutation(async ({ ctx, input }) => {
      const realmId = await requireMapPowerRealmId(ctx, input.realm, "map_approve");
      assertRealmEdit(await loadPendingEdit(ctx.db, input.editId), realmId);
      return approveEditRequest(ctx.db, input, ctx.user?.clerkUserId ?? "system");
    }),

  realmRejectEdit: rateLimitedMutationProcedure
    .input(reviewInput.extend(realmScopeInput.shape))
    .mutation(async ({ ctx, input }) => {
      const realmId = await requireMapPowerRealmId(ctx, input.realm, "map_approve");
      assertRealmEdit(await loadPendingEdit(ctx.db, input.editId), realmId);
      return rejectEditRequest(ctx.db, input, ctx.user?.clerkUserId ?? "system");
    }),
});
