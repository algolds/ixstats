/**
 * Batched DB primitives, FK validation, and TOCTOU guards for `applySnapshotToRealm` (Plan 473).
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { snapshotRows, type RowRef } from "./map-change-log";
import {
  SNAPSHOT_CHUNK_SIZE,
  SNAPSHOT_WRITE_BATCH,
  LiveMapChangedError,
  chunkArray,
  nullableJson,
  toJsonValue,
  type ExpectedLiveCounts,
  type SnapshotLayerRow,
} from "./map-snapshot-types";

type Db = PrismaClient | Prisma.TransactionClient;

/** Batched snapshot of MapLayer/MapLabel/NamedRiver/NamedLake/TransportRoute rows for MapChangeLog. */
export async function snapshotMapRowsBatched(
  tx: Db,
  refs: readonly RowRef[]
): Promise<Record<string, Prisma.JsonObject | null>> {
  const out: Record<string, Prisma.JsonObject | null> = {};
  for (const r of refs) out[`${r.table}:${r.id}`] = null;

  const byTable = new Map<RowRef["table"], string[]>();
  for (const r of refs) {
    const list = byTable.get(r.table) ?? [];
    list.push(r.id);
    byTable.set(r.table, list);
  }

  const fetchBatch = async (
    table: RowRef["table"],
    findMany:
      | ((args: { where: { id: { in: string[] } }; take: number }) => Promise<Array<{ id: string }>>)
      | undefined
  ) => {
    const ids = byTable.get(table);
    if (!ids || ids.length === 0) return;
    if (typeof findMany === "function") {
      for (const batch of chunkArray(ids, SNAPSHOT_CHUNK_SIZE)) {
        const rows = await findMany({ where: { id: { in: batch } }, take: batch.length });
        for (const row of rows) {
          out[`${table}:${row.id}`] = toJsonValue(row as unknown as Prisma.JsonObject);
        }
      }
      return;
    }
    Object.assign(out, await snapshotRows(tx, ids.map((id) => ({ table, id }))));
  };

  await Promise.all([
    fetchBatch("MapLayer", tx.mapLayer?.findMany?.bind(tx.mapLayer)),
    fetchBatch("MapLabel", tx.mapLabel?.findMany?.bind(tx.mapLabel)),
    fetchBatch("NamedRiver", tx.namedRiver?.findMany?.bind(tx.namedRiver)),
    fetchBatch("NamedLake", tx.namedLake?.findMany?.bind(tx.namedLake)),
    fetchBatch("TransportRoute", tx.transportRoute?.findMany?.bind(tx.transportRoute)),
  ]);
  return out;
}

/** Filters referenced `countryId`s against existing `Country` rows in `realmId` to prevent P2003 FK crashes. */
export async function resolveExistingCountryIds(
  tx: Db,
  realmId: string,
  referenced: Set<string>
): Promise<Set<string> | null> {
  if (referenced.size === 0 || typeof tx.country?.findMany !== "function") return null;
  const existing = new Set<string>();
  for (const batch of chunkArray([...referenced], SNAPSHOT_CHUNK_SIZE)) {
    const rows = await tx.country.findMany({
      where: { id: { in: batch }, realmId },
      select: { id: true },
    });
    for (const r of rows) existing.add(r.id);
  }
  return existing;
}

/** Verifies no concurrent edits or deletions landed on `realmId` since `liveReadAt`. */
export async function assertLiveMapUnchanged(
  tx: Db,
  realmId: string,
  liveReadAt: Date,
  readCounts: {
    allLayers: number;
    activeLayers: number;
    labels: number;
    rivers: number;
    lakes: number;
    routes: number;
  },
  expected?: ExpectedLiveCounts
): Promise<void> {
  const [changedLayers, changedLabels, curAllLayers, curActiveLayers, curLabels] =
    await Promise.all([
      tx.mapLayer.count({ where: { realmId, updatedAt: { gt: liveReadAt } } }),
      tx.mapLabel.count({ where: { realmId, countryId: null, updatedAt: { gt: liveReadAt } } }),
      tx.mapLayer.count({ where: { realmId } }),
      tx.mapLayer.count({ where: { realmId, isActive: true } }),
      tx.mapLabel.count({ where: { realmId, countryId: null, status: "approved" } }),
    ]);

  if (
    changedLayers + changedLabels > 0 ||
    curAllLayers !== readCounts.allLayers ||
    curLabels !== readCounts.labels
  ) {
    throw new LiveMapChangedError();
  }
  if (expected && (curActiveLayers !== expected.activeLayers || curLabels !== expected.labels)) {
    throw new LiveMapChangedError();
  }

  const checkCount = async (
    countFn: ((args: { where: Record<string, unknown> }) => Promise<number>) | undefined,
    where: Record<string, unknown>,
    readCount: number,
    expectedCount?: number
  ) => {
    if (typeof countFn !== "function") return;
    const [changed, curTotal] = await Promise.all([
      countFn({ where: { ...where, updatedAt: { gt: liveReadAt } } }),
      countFn({ where }),
    ]);
    if (changed > 0 || curTotal !== readCount) throw new LiveMapChangedError();
    if (expectedCount !== undefined && curTotal !== expectedCount) throw new LiveMapChangedError();
  };

  await Promise.all([
    checkCount(
      tx.namedRiver?.count?.bind(tx.namedRiver),
      { realmId, countryId: null, status: "approved" },
      readCounts.rivers,
      expected?.rivers
    ),
    checkCount(
      tx.namedLake?.count?.bind(tx.namedLake),
      { realmId, countryId: null, status: "approved" },
      readCounts.lakes,
      expected?.lakes
    ),
    checkCount(
      tx.transportRoute?.count?.bind(tx.transportRoute),
      { realmId, countryId: null },
      readCounts.routes,
      expected?.routes
    ),
  ]);
}

/** Creates MapLayer rows in chunked `createManyAndReturn` (or 25-row Promise.all fallback). */
export async function createLayersBatched(
  tx: Db,
  realmId: string,
  layersToCreate: SnapshotLayerRow[],
  validCountries: Set<string> | null
): Promise<RowRef[]> {
  const createdRefs: RowRef[] = [];
  if (layersToCreate.length === 0) return createdRefs;

  const sanitizeCountry = (cid: string | null) =>
    cid && (!validCountries || validCountries.has(cid)) ? cid : null;

  const toCreateData = (row: SnapshotLayerRow) => ({
    realmId,
    layerType: row.layerType,
    featureId: row.featureId,
    geometry: row.geometry as Prisma.InputJsonValue,
    properties: row.properties as Prisma.InputJsonValue,
    countryId: sanitizeCountry(row.countryId),
    displayName: row.displayName,
    areaSqKm: row.areaSqKm,
    centroid: nullableJson(row.centroid),
    boundingBox: nullableJson(row.boundingBox),
    neighbors: nullableJson(row.neighbors),
    isActive: row.isActive,
  });

  if (typeof tx.mapLayer.createManyAndReturn === "function") {
    for (const batch of chunkArray(layersToCreate, SNAPSHOT_CHUNK_SIZE)) {
      const created = await tx.mapLayer.createManyAndReturn({
        select: { id: true },
        data: batch.map(toCreateData),
      });
      for (const row of created) createdRefs.push({ table: "MapLayer", id: row.id });
    }
    return createdRefs;
  }

  for (const batch of chunkArray(layersToCreate, SNAPSHOT_WRITE_BATCH)) {
    const ids = await Promise.all(
      batch.map(async (row) => {
        const created = await tx.mapLayer.create({
          select: { id: true },
          data: toCreateData(row),
        });
        return created.id;
      })
    );
    for (const id of ids) createdRefs.push({ table: "MapLayer", id });
  }
  return createdRefs;
}
