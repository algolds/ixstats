/**
 * Realm-owned rivers, lakes, and routes (Batch 3):
 * Border-crossing features (`countryId: null`, `realmId` set) edited by realm map admins only.
 * Players keep their nation's own rivers, lakes, and routes; existing nation features stay untouched.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { LineString, MultiPolygon, Polygon } from "geojson";
import { EARTH_RADIUS_KM, polygonalAreaSqKm } from "~/lib/maps/planet";
import { invalidateCache } from "~/lib/cache";
import { broadcastMapUpdate } from "~/lib/maps/map-update-bus";
import { realmRadiusKmById } from "~/server/modules/realms/realms.map";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { withMapChange } from "./map-change-log";
import { isDraftRealm } from "./map-draft-guard";

function lineLengthKm(coords: ReadonlyArray<ReadonlyArray<number>>, radiusKm: number): number {
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const [lon1, lat1] = coords[i - 1]!;
    const [lon2, lat2] = coords[i]!;
    const dLat = ((lat2! - lat1!) * Math.PI) / 180;
    const dLon = ((lon2! - lon1!) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1! * Math.PI) / 180) *
        Math.cos((lat2! * Math.PI) / 180) *
        Math.sin(dLon / 2) ** 2;
    total += 2 * radiusKm * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  return Math.round(total * 10) / 10;
}

/** Clears the cached map features and tells open maps that realm water or routes changed. */
export async function notifyRealmFeatures(
  db: PrismaClient,
  realmId: string,
  kind: "river" | "lake" | "route"
) {
  await invalidateCache(["geoCore.getAllMapFeatures", "transport.getAllRoutesGeoJSON"]).catch(
    () => undefined
  );
  await invalidateRealmMap(db, realmId, { physical: false }).catch(() => undefined);
  if (!(await isDraftRealm(db, realmId).catch(() => false))) {
    broadcastMapUpdate(kind, undefined, realmId);
  }
}

/** Lists all realm-owned (border-crossing) rivers, lakes, and routes for `realmId` (metadata only). */
export async function listRealmWaterAndRoutes(db: PrismaClient, realmId: string) {
  const [rivers, lakes, routes] = await Promise.all([
    db.namedRiver.findMany({
      where: { realmId, countryId: null, status: "approved" },
      orderBy: { name: "asc" },
      select: { id: true, name: true, lengthKm: true, wikiPageTitle: true },
      take: 500,
    }),
    db.namedLake.findMany({
      where: { realmId, countryId: null, status: "approved" },
      orderBy: { name: "asc" },
      select: { id: true, name: true, areaSqKm: true, wikiPageTitle: true },
      take: 500,
    }),
    db.transportRoute.findMany({
      where: { realmId, countryId: null },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, routeType: true, lengthKm: true, status: true },
      take: 500,
    }),
  ]);
  return { rivers, lakes, routes };
}

export async function createRealmRiver(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: { name: string; geometry: LineString; wikiPageTitle?: string | null }
) {
  const radiusKm = await realmRadiusKmById(db, realmId).catch(() => EARTH_RADIUS_KM);
  const lengthKm = lineLengthKm(input.geometry.coordinates, radiusKm);
  const { result } = await withMapChange(
    db,
    { realmId, userId, kind: "realm-river", summary: `Added realm river "${input.name.trim()}"` },
    [],
    async () => {
      const created = await db.namedRiver.create({
        data: {
          realmId,
          countryId: null,
          name: input.name.trim(),
          geometry: input.geometry as unknown as Prisma.InputJsonValue,
          lengthKm,
          wikiPageTitle: input.wikiPageTitle ?? null,
          editableByOwner: false,
          status: "approved",
          submittedBy: userId,
        },
        select: { id: true, name: true, lengthKm: true, geometry: true },
      });
      return { result: created, created: [{ table: "NamedRiver", id: created.id }] };
    }
  );
  await notifyRealmFeatures(db, realmId, "river");
  return result;
}

export async function deleteRealmRiver(
  db: PrismaClient,
  realmId: string,
  riverId: string,
  userId: string
): Promise<boolean> {
  const existing = await db.namedRiver.findFirst({
    where: { id: riverId, realmId, countryId: null },
    select: { id: true, name: true },
  });
  if (!existing) return false;
  await withMapChange(
    db,
    { realmId, userId, kind: "realm-river", summary: `Deleted realm river "${existing.name}"` },
    [{ table: "NamedRiver", id: existing.id }],
    async () => ({ result: await db.namedRiver.delete({ where: { id: existing.id } }) })
  );
  await notifyRealmFeatures(db, realmId, "river");
  return true;
}

export async function createRealmLake(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: { name: string; geometry: Polygon | MultiPolygon; wikiPageTitle?: string | null }
) {
  const radiusKm = await realmRadiusKmById(db, realmId).catch(() => EARTH_RADIUS_KM);
  const areaSqKm = Math.round(polygonalAreaSqKm(input.geometry, radiusKm) * 10) / 10;
  const { result } = await withMapChange(
    db,
    { realmId, userId, kind: "realm-lake", summary: `Added realm lake "${input.name.trim()}"` },
    [],
    async () => {
      const created = await db.namedLake.create({
        data: {
          realmId,
          countryId: null,
          name: input.name.trim(),
          geometry: input.geometry as unknown as Prisma.InputJsonValue,
          areaSqKm,
          wikiPageTitle: input.wikiPageTitle ?? null,
          editableByOwner: false,
          status: "approved",
          submittedBy: userId,
        },
        select: { id: true, name: true, areaSqKm: true, geometry: true },
      });
      return { result: created, created: [{ table: "NamedLake", id: created.id }] };
    }
  );
  await notifyRealmFeatures(db, realmId, "lake");
  return result;
}

export async function deleteRealmLake(
  db: PrismaClient,
  realmId: string,
  lakeId: string,
  userId: string
): Promise<boolean> {
  const existing = await db.namedLake.findFirst({
    where: { id: lakeId, realmId, countryId: null },
    select: { id: true, name: true },
  });
  if (!existing) return false;
  await withMapChange(
    db,
    { realmId, userId, kind: "realm-lake", summary: `Deleted realm lake "${existing.name}"` },
    [{ table: "NamedLake", id: existing.id }],
    async () => ({ result: await db.namedLake.delete({ where: { id: existing.id } }) })
  );
  await notifyRealmFeatures(db, realmId, "lake");
  return true;
}

export async function createRealmRoute(
  db: PrismaClient,
  realmId: string,
  userId: string,
  input: { name: string; routeType: string; geometry: LineString }
) {
  const radiusKm = await realmRadiusKmById(db, realmId).catch(() => EARTH_RADIUS_KM);
  const lengthKm = lineLengthKm(input.geometry.coordinates, radiusKm);
  const { result } = await withMapChange(
    db,
    { realmId, userId, kind: "realm-route", summary: `Added realm route "${input.name.trim()}"` },
    [],
    async () => {
      const created = await db.transportRoute.create({
        data: {
          realmId,
          countryId: null,
          name: input.name.trim(),
          routeType: input.routeType,
          geometry: input.geometry as unknown as Prisma.InputJsonValue,
          lengthKm,
          isInternational: true,
          status: "operational",
        },
        select: { id: true, name: true, routeType: true, lengthKm: true, geometry: true },
      });
      return { result: created, created: [{ table: "TransportRoute", id: created.id }] };
    }
  );
  await notifyRealmFeatures(db, realmId, "route");
  return result;
}

export async function deleteRealmRoute(
  db: PrismaClient,
  realmId: string,
  routeId: string,
  userId: string
): Promise<boolean> {
  const existing = await db.transportRoute.findFirst({
    where: { id: routeId, realmId, countryId: null },
    select: { id: true, name: true, routeType: true },
  });
  if (!existing) return false;
  await withMapChange(
    db,
    {
      realmId,
      userId,
      kind: "realm-route",
      summary: `Deleted realm route "${existing.name ?? existing.routeType}"`,
    },
    [{ table: "TransportRoute", id: existing.id }],
    async () => ({ result: await db.transportRoute.delete({ where: { id: existing.id } }) })
  );
  await notifyRealmFeatures(db, realmId, "route");
  return true;
}
