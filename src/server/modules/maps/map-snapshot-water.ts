/**
 * Capture, clone, diff, and transaction-apply helpers for realm-owned rivers, lakes, and routes
 * (`countryId: null`) inside `RealmMapSnapshot` (Plan 473).
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { RowRef } from "./map-change-log";
import {
  MAX_SNAPSHOT_WATER_ROUTES,
  SNAPSHOT_CHUNK_SIZE,
  SNAPSHOT_WRITE_BATCH,
  chunkArray,
  extractDraftSourceId,
  makeDraftRowId,
  nullableJson,
  stableJson,
  toJsonValue,
  type SnapshotLakeRow,
  type SnapshotRiverRow,
  type SnapshotRouteRow,
} from "./map-snapshot-types";

type Db = PrismaClient | Prisma.TransactionClient;

export interface CapturedWaterRoutes {
  realmRivers: SnapshotRiverRow[];
  realmLakes: SnapshotLakeRow[];
  realmRoutes: SnapshotRouteRow[];
}

export interface WaterRoutesDiffPlan {
  liveCounts: { rivers: number; lakes: number; routes: number };
  riversToUpdate: Array<{ id: string; data: SnapshotRiverRow }>;
  riversToCreate: SnapshotRiverRow[];
  riversToDelete: string[];
  lakesToUpdate: Array<{ id: string; data: SnapshotLakeRow }>;
  lakesToCreate: SnapshotLakeRow[];
  lakesToDelete: string[];
  routesToUpdate: Array<{ id: string; data: SnapshotRouteRow }>;
  routesToCreate: SnapshotRouteRow[];
  routesToDelete: string[];
  existingTouches: RowRef[];
  totalOps: number;
}

const rowChanged = (a: object, b: object) =>
  stableJson(a as unknown as Prisma.JsonObject) !== stableJson(b as unknown as Prisma.JsonObject);

export async function captureRealmWaterRoutes(db: Db, realmId: string): Promise<CapturedWaterRoutes> {
  const [rivers, lakes, routes] = await Promise.all([
    typeof db.namedRiver?.findMany === "function"
      ? db.namedRiver.findMany({
          where: { realmId, countryId: null, status: "approved" },
          orderBy: { id: "asc" },
          take: MAX_SNAPSHOT_WATER_ROUTES,
          select: {
            id: true,
            name: true,
            geometry: true,
            lengthKm: true,
            wikiPageTitle: true,
            wikiSource: true,
            editableByOwner: true,
          },
        })
      : Promise.resolve([]),
    typeof db.namedLake?.findMany === "function"
      ? db.namedLake.findMany({
          where: { realmId, countryId: null, status: "approved" },
          orderBy: { id: "asc" },
          take: MAX_SNAPSHOT_WATER_ROUTES,
          select: {
            id: true,
            name: true,
            geometry: true,
            areaSqKm: true,
            maxDepthM: true,
            wikiPageTitle: true,
            wikiSource: true,
            editableByOwner: true,
          },
        })
      : Promise.resolve([]),
    typeof db.transportRoute?.findMany === "function"
      ? db.transportRoute.findMany({
          where: { realmId, countryId: null },
          orderBy: { id: "asc" },
          take: MAX_SNAPSHOT_WATER_ROUTES,
          select: {
            id: true,
            routeType: true,
            name: true,
            geometry: true,
            stops: true,
            properties: true,
            isInternational: true,
            status: true,
            builtYear: true,
            capacity: true,
            costBillion: true,
            terrainDifficulty: true,
            lengthKm: true,
            speedKmh: true,
          },
        })
      : Promise.resolve([]),
  ]);

  return {
    realmRivers: rivers.map((r) => ({
      sourceId: extractDraftSourceId(r.id, realmId),
      name: r.name,
      geometry: toJsonValue(r.geometry),
      lengthKm: r.lengthKm,
      wikiPageTitle: r.wikiPageTitle,
      wikiSource: r.wikiSource,
      editableByOwner: r.editableByOwner,
    })),
    realmLakes: lakes.map((l) => ({
      sourceId: extractDraftSourceId(l.id, realmId),
      name: l.name,
      geometry: toJsonValue(l.geometry),
      areaSqKm: l.areaSqKm,
      maxDepthM: l.maxDepthM,
      wikiPageTitle: l.wikiPageTitle,
      wikiSource: l.wikiSource,
      editableByOwner: l.editableByOwner,
    })),
    realmRoutes: routes.map((rt) => ({
      sourceId: extractDraftSourceId(rt.id, realmId),
      routeType: rt.routeType,
      name: rt.name,
      geometry: toJsonValue(rt.geometry),
      stops: rt.stops ? toJsonValue(rt.stops) : null,
      properties: rt.properties ? toJsonValue(rt.properties) : null,
      isInternational: rt.isInternational,
      status: rt.status,
      builtYear: rt.builtYear,
      capacity: rt.capacity,
      costBillion: rt.costBillion,
      terrainDifficulty: rt.terrainDifficulty,
      lengthKm: rt.lengthKm,
      speedKmh: rt.speedKmh,
    })),
  };
}

export async function cloneWaterRoutesToRealm(
  tx: Db,
  targetRealmId: string,
  data: {
    realmRivers?: SnapshotRiverRow[];
    realmLakes?: SnapshotLakeRow[];
    realmRoutes?: SnapshotRouteRow[];
  },
  submittedBy: string
): Promise<void> {
  const rivers = data.realmRivers ?? [];
  if (rivers.length > 0 && typeof tx.namedRiver?.createMany === "function") {
    for (const batch of chunkArray(rivers, SNAPSHOT_CHUNK_SIZE)) {
      await tx.namedRiver.createMany({
        data: batch.map((r) => ({
          id: makeDraftRowId(targetRealmId, r.sourceId),
          realmId: targetRealmId,
          countryId: null,
          name: r.name,
          geometry: r.geometry as Prisma.InputJsonValue,
          lengthKm: r.lengthKm,
          wikiPageTitle: r.wikiPageTitle,
          wikiSource: r.wikiSource,
          editableByOwner: r.editableByOwner,
          status: "approved",
          submittedBy,
        })),
      });
    }
  }

  const lakes = data.realmLakes ?? [];
  if (lakes.length > 0 && typeof tx.namedLake?.createMany === "function") {
    for (const batch of chunkArray(lakes, SNAPSHOT_CHUNK_SIZE)) {
      await tx.namedLake.createMany({
        data: batch.map((l) => ({
          id: makeDraftRowId(targetRealmId, l.sourceId),
          realmId: targetRealmId,
          countryId: null,
          name: l.name,
          geometry: l.geometry as Prisma.InputJsonValue,
          areaSqKm: l.areaSqKm,
          maxDepthM: l.maxDepthM,
          wikiPageTitle: l.wikiPageTitle,
          wikiSource: l.wikiSource,
          editableByOwner: l.editableByOwner,
          status: "approved",
          submittedBy,
        })),
      });
    }
  }

  const routes = data.realmRoutes ?? [];
  if (routes.length > 0 && typeof tx.transportRoute?.createMany === "function") {
    for (const batch of chunkArray(routes, SNAPSHOT_CHUNK_SIZE)) {
      await tx.transportRoute.createMany({
        data: batch.map((rt) => ({
          id: makeDraftRowId(targetRealmId, rt.sourceId),
          realmId: targetRealmId,
          countryId: null,
          routeType: rt.routeType,
          name: rt.name,
          geometry: rt.geometry as Prisma.InputJsonValue,
          stops: nullableJson(rt.stops),
          properties: nullableJson(rt.properties),
          isInternational: rt.isInternational,
          status: rt.status,
          builtYear: rt.builtYear,
          capacity: rt.capacity,
          costBillion: rt.costBillion,
          terrainDifficulty: rt.terrainDifficulty,
          lengthKm: rt.lengthKm,
          speedKmh: rt.speedKmh,
        })),
      });
    }
  }
}

export async function planWaterRoutesApply(
  db: Db,
  realmId: string,
  target: {
    realmRivers?: SnapshotRiverRow[];
    realmLakes?: SnapshotLakeRow[];
    realmRoutes?: SnapshotRouteRow[];
  }
): Promise<WaterRoutesDiffPlan> {
  const current = await captureRealmWaterRoutes(db, realmId);
  const liveRivers = new Map(current.realmRivers.map((r) => [r.sourceId, r]));
  const targetRivers = new Map((target.realmRivers ?? []).map((r) => [r.sourceId, r]));
  const liveLakes = new Map(current.realmLakes.map((l) => [l.sourceId, l]));
  const targetLakes = new Map((target.realmLakes ?? []).map((l) => [l.sourceId, l]));
  const liveRoutes = new Map(current.realmRoutes.map((rt) => [rt.sourceId, rt]));
  const targetRoutes = new Map((target.realmRoutes ?? []).map((rt) => [rt.sourceId, rt]));

  // When a pre-Plan-473 checkpoint has undefined (not an array) for these fields, leave live rows untouched.
  const hasRivers = target.realmRivers !== undefined;
  const hasLakes = target.realmLakes !== undefined;
  const hasRoutes = target.realmRoutes !== undefined;

  const riversToUpdate: Array<{ id: string; data: SnapshotRiverRow }> = [];
  const riversToCreate: SnapshotRiverRow[] = [];
  const riversToDelete: string[] = [];
  if (hasRivers) {
    for (const [id, next] of targetRivers) {
      const cur = liveRivers.get(id);
      if (!cur) riversToCreate.push(next);
      else if (rowChanged(cur, next)) riversToUpdate.push({ id, data: next });
    }
    for (const id of liveRivers.keys()) {
      if (!targetRivers.has(id)) riversToDelete.push(id);
    }
  }

  const lakesToUpdate: Array<{ id: string; data: SnapshotLakeRow }> = [];
  const lakesToCreate: SnapshotLakeRow[] = [];
  const lakesToDelete: string[] = [];
  if (hasLakes) {
    for (const [id, next] of targetLakes) {
      const cur = liveLakes.get(id);
      if (!cur) lakesToCreate.push(next);
      else if (rowChanged(cur, next)) lakesToUpdate.push({ id, data: next });
    }
    for (const id of liveLakes.keys()) {
      if (!targetLakes.has(id)) lakesToDelete.push(id);
    }
  }

  const routesToUpdate: Array<{ id: string; data: SnapshotRouteRow }> = [];
  const routesToCreate: SnapshotRouteRow[] = [];
  const routesToDelete: string[] = [];
  if (hasRoutes) {
    for (const [id, next] of targetRoutes) {
      const cur = liveRoutes.get(id);
      if (!cur) routesToCreate.push(next);
      else if (rowChanged(cur, next)) routesToUpdate.push({ id, data: next });
    }
    for (const id of liveRoutes.keys()) {
      if (!targetRoutes.has(id)) routesToDelete.push(id);
    }
  }

  const existingTouches: RowRef[] = [
    ...riversToUpdate.map((r): RowRef => ({ table: "NamedRiver", id: r.id })),
    ...riversToDelete.map((id): RowRef => ({ table: "NamedRiver", id })),
    ...lakesToUpdate.map((l): RowRef => ({ table: "NamedLake", id: l.id })),
    ...lakesToDelete.map((id): RowRef => ({ table: "NamedLake", id })),
    ...routesToUpdate.map((rt): RowRef => ({ table: "TransportRoute", id: rt.id })),
    ...routesToDelete.map((id): RowRef => ({ table: "TransportRoute", id })),
  ];
  const totalOps =
    existingTouches.length +
    riversToCreate.length +
    lakesToCreate.length +
    routesToCreate.length;

  return {
    liveCounts: {
      rivers: current.realmRivers.length,
      lakes: current.realmLakes.length,
      routes: current.realmRoutes.length,
    },
    riversToUpdate,
    riversToCreate,
    riversToDelete,
    lakesToUpdate,
    lakesToCreate,
    lakesToDelete,
    routesToUpdate,
    routesToCreate,
    routesToDelete,
    existingTouches,
    totalOps,
  };
}

async function resolveOccupiedIds(
  findMany:
    | ((args: { where: { id: { in: string[] } }; select: { id: true } }) => Promise<Array<{ id: string }>>)
    | undefined,
  candidates: string[]
): Promise<Set<string>> {
  const valid = candidates.filter((id) => typeof id === "string" && id.length > 0);
  if (valid.length === 0 || typeof findMany !== "function") return new Set();
  const occupied = new Set<string>();
  for (const batch of chunkArray(valid, SNAPSHOT_CHUNK_SIZE)) {
    const rows = await findMany({ where: { id: { in: batch } }, select: { id: true } });
    for (const r of rows) occupied.add(r.id);
  }
  return occupied;
}

export async function applyWaterRoutesInTx(
  tx: Db,
  realmId: string,
  userId: string,
  plan: WaterRoutesDiffPlan
): Promise<RowRef[]> {
  const createdRefs: RowRef[] = [];

  // Rivers
  if (plan.riversToDelete.length > 0 && typeof tx.namedRiver?.deleteMany === "function") {
    for (const batch of chunkArray(plan.riversToDelete, SNAPSHOT_CHUNK_SIZE)) {
      await tx.namedRiver.deleteMany({ where: { id: { in: batch }, realmId } });
    }
  }
  for (const batch of chunkArray(plan.riversToUpdate, SNAPSHOT_WRITE_BATCH)) {
    await Promise.all(
      batch.map((upd) =>
        tx.namedRiver.update({
          where: { id: upd.id },
          data: {
            name: upd.data.name,
            geometry: upd.data.geometry as Prisma.InputJsonValue,
            lengthKm: upd.data.lengthKm,
            wikiPageTitle: upd.data.wikiPageTitle,
            wikiSource: upd.data.wikiSource,
            editableByOwner: upd.data.editableByOwner,
          },
        })
      )
    );
  }
  if (plan.riversToCreate.length > 0 && typeof tx.namedRiver?.create === "function") {
    const occupied = await resolveOccupiedIds(
      tx.namedRiver.findMany?.bind(tx.namedRiver),
      plan.riversToCreate.map((r) => r.sourceId)
    );
    for (const batch of chunkArray(plan.riversToCreate, SNAPSHOT_WRITE_BATCH)) {
      const ids = await Promise.all(
        batch.map(async (r) => {
          const reuseId = r.sourceId && !occupied.has(r.sourceId) ? r.sourceId : undefined;
          if (reuseId) occupied.add(reuseId);
          const created = await tx.namedRiver.create({
            select: { id: true },
            data: {
              ...(reuseId ? { id: reuseId } : {}),
              realmId,
              countryId: null,
              name: r.name,
              geometry: r.geometry as Prisma.InputJsonValue,
              lengthKm: r.lengthKm,
              wikiPageTitle: r.wikiPageTitle,
              wikiSource: r.wikiSource,
              editableByOwner: r.editableByOwner,
              status: "approved",
              submittedBy: userId,
            },
          });
          return created.id;
        })
      );
      for (const id of ids) createdRefs.push({ table: "NamedRiver", id });
    }
  }

  // Lakes
  if (plan.lakesToDelete.length > 0 && typeof tx.namedLake?.deleteMany === "function") {
    for (const batch of chunkArray(plan.lakesToDelete, SNAPSHOT_CHUNK_SIZE)) {
      await tx.namedLake.deleteMany({ where: { id: { in: batch }, realmId } });
    }
  }
  for (const batch of chunkArray(plan.lakesToUpdate, SNAPSHOT_WRITE_BATCH)) {
    await Promise.all(
      batch.map((upd) =>
        tx.namedLake.update({
          where: { id: upd.id },
          data: {
            name: upd.data.name,
            geometry: upd.data.geometry as Prisma.InputJsonValue,
            areaSqKm: upd.data.areaSqKm,
            maxDepthM: upd.data.maxDepthM,
            wikiPageTitle: upd.data.wikiPageTitle,
            wikiSource: upd.data.wikiSource,
            editableByOwner: upd.data.editableByOwner,
          },
        })
      )
    );
  }
  if (plan.lakesToCreate.length > 0 && typeof tx.namedLake?.create === "function") {
    const occupied = await resolveOccupiedIds(
      tx.namedLake.findMany?.bind(tx.namedLake),
      plan.lakesToCreate.map((l) => l.sourceId)
    );
    for (const batch of chunkArray(plan.lakesToCreate, SNAPSHOT_WRITE_BATCH)) {
      const ids = await Promise.all(
        batch.map(async (l) => {
          const reuseId = l.sourceId && !occupied.has(l.sourceId) ? l.sourceId : undefined;
          if (reuseId) occupied.add(reuseId);
          const created = await tx.namedLake.create({
            select: { id: true },
            data: {
              ...(reuseId ? { id: reuseId } : {}),
              realmId,
              countryId: null,
              name: l.name,
              geometry: l.geometry as Prisma.InputJsonValue,
              areaSqKm: l.areaSqKm,
              maxDepthM: l.maxDepthM,
              wikiPageTitle: l.wikiPageTitle,
              wikiSource: l.wikiSource,
              editableByOwner: l.editableByOwner,
              status: "approved",
              submittedBy: userId,
            },
          });
          return created.id;
        })
      );
      for (const id of ids) createdRefs.push({ table: "NamedLake", id });
    }
  }

  // Routes
  if (plan.routesToDelete.length > 0 && typeof tx.transportRoute?.deleteMany === "function") {
    for (const batch of chunkArray(plan.routesToDelete, SNAPSHOT_CHUNK_SIZE)) {
      await tx.transportRoute.deleteMany({ where: { id: { in: batch }, realmId } });
    }
  }
  for (const batch of chunkArray(plan.routesToUpdate, SNAPSHOT_WRITE_BATCH)) {
    await Promise.all(
      batch.map((upd) =>
        tx.transportRoute.update({
          where: { id: upd.id },
          data: {
            routeType: upd.data.routeType,
            name: upd.data.name,
            geometry: upd.data.geometry as Prisma.InputJsonValue,
            stops: nullableJson(upd.data.stops),
            properties: nullableJson(upd.data.properties),
            isInternational: upd.data.isInternational,
            status: upd.data.status,
            builtYear: upd.data.builtYear,
            capacity: upd.data.capacity,
            costBillion: upd.data.costBillion,
            terrainDifficulty: upd.data.terrainDifficulty,
            lengthKm: upd.data.lengthKm,
            speedKmh: upd.data.speedKmh,
          },
        })
      )
    );
  }
  if (plan.routesToCreate.length > 0 && typeof tx.transportRoute?.create === "function") {
    const occupied = await resolveOccupiedIds(
      tx.transportRoute.findMany?.bind(tx.transportRoute),
      plan.routesToCreate.map((rt) => rt.sourceId)
    );
    for (const batch of chunkArray(plan.routesToCreate, SNAPSHOT_WRITE_BATCH)) {
      const ids = await Promise.all(
        batch.map(async (rt) => {
          const reuseId = rt.sourceId && !occupied.has(rt.sourceId) ? rt.sourceId : undefined;
          if (reuseId) occupied.add(reuseId);
          const created = await tx.transportRoute.create({
            select: { id: true },
            data: {
              ...(reuseId ? { id: reuseId } : {}),
              realmId,
              countryId: null,
              routeType: rt.routeType,
              name: rt.name,
              geometry: rt.geometry as Prisma.InputJsonValue,
              stops: nullableJson(rt.stops),
              properties: nullableJson(rt.properties),
              isInternational: rt.isInternational,
              status: rt.status,
              builtYear: rt.builtYear,
              capacity: rt.capacity,
              costBillion: rt.costBillion,
              terrainDifficulty: rt.terrainDifficulty,
              lengthKm: rt.lengthKm,
              speedKmh: rt.speedKmh,
            },
          });
          return created.id;
        })
      );
      for (const id of ids) createdRefs.push({ table: "TransportRoute", id });
    }
  }

  return createdRefs;
}
