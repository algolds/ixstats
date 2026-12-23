/**
 * Realm map checkpoints (Batch 2): full snapshots capped at 10 per realm (oldest dropped),
 * guarded revertable restore, and "What changed since / Compare" against a checkpoint or date.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import {
  applySnapshotToRealm,
  captureRealmSnapshot,
  parseRealmSnapshot,
  summarizeSnapshot,
  type RealmMapSnapshot,
  type SnapshotLabelRow,
  type SnapshotLakeRow,
  type SnapshotLayerRow,
  type SnapshotRiverRow,
  type SnapshotRouteRow,
  type SnapshotSummary,
} from "./map-snapshot";
import { LONG_TX } from "./map-change-log";
import { diffSnapshots, type MapDiffResult } from "./map-merge";

export const MAX_CHECKPOINTS_PER_REALM = 10;

export interface CheckpointMeta {
  id: string;
  realmId: string;
  name: string;
  createdBy: string;
  summary: SnapshotSummary;
  createdAt: Date;
}

export interface CompareMapResult {
  label: string;
  comparedAt: string;
  diff: MapDiffResult;
}

function parseSummary(raw: Prisma.JsonValue): SnapshotSummary {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      layerCount: 0,
      nationCount: 0,
      labelCount: 0,
      riverCount: 0,
      lakeCount: 0,
      routeCount: 0,
    };
  }
  const o = raw as Record<string, Prisma.JsonValue>;
  return {
    layerCount: Number(o.layerCount) || 0,
    nationCount: Number(o.nationCount) || 0,
    labelCount: Number(o.labelCount) || 0,
    riverCount: Number(o.riverCount) || 0,
    lakeCount: Number(o.lakeCount) || 0,
    routeCount: Number(o.routeCount) || 0,
  };
}

/** Lists a realm's checkpoints newest first (metadata only, without snapshot payloads). */
export async function listCheckpoints(
  db: PrismaClient,
  realmId: string
): Promise<CheckpointMeta[]> {
  const rows = await db.mapCheckpoint.findMany({
    where: { realmId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      realmId: true,
      name: true,
      createdBy: true,
      summary: true,
      createdAt: true,
    },
  });
  return rows.map((r) => ({ ...r, summary: parseSummary(r.summary) }));
}

/** Captures a full realm map checkpoint and prunes the oldest rows beyond `MAX_CHECKPOINTS_PER_REALM` (10). */
export async function createCheckpoint(
  db: PrismaClient,
  realmId: string,
  userId: string,
  name: string,
  /** False for an editor who may not delete other people's checkpoints: a save that would drop one is refused. */
  canDropAny = true
): Promise<{ checkpoint: CheckpointMeta; prunedCount: number }> {
  const trimmed = name.trim();
  const snapshot = await captureRealmSnapshot(db, realmId);
  const summary = summarizeSnapshot(snapshot);

  const run = async (client: Pick<PrismaClient, "mapCheckpoint">) => {
    const created = await client.mapCheckpoint.create({
      data: {
        realmId,
        name: trimmed,
        createdBy: userId,
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
        summary: summary as unknown as Prisma.InputJsonValue,
      },
      select: {
        id: true,
        realmId: true,
        name: true,
        createdBy: true,
        summary: true,
        createdAt: true,
      },
    });

    const overflow = await client.mapCheckpoint.findMany({
      where: { realmId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: MAX_CHECKPOINTS_PER_REALM,
      select: { id: true, createdBy: true },
    });
    if (!canDropAny && overflow.some((o) => o.createdBy !== userId)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: `This realm has ${MAX_CHECKPOINTS_PER_REALM} checkpoints and the oldest is someone else's. Delete one of yours, or ask the realm founder to make room.`,
      });
    }
    if (overflow.length > 0) {
      await client.mapCheckpoint.deleteMany({
        where: { realmId, id: { in: overflow.map((o) => o.id) } },
      });
    }
    return {
      checkpoint: { ...created, summary },
      prunedCount: overflow.length,
    };
  };

  return typeof db.$transaction === "function" ? db.$transaction((tx) => run(tx), LONG_TX) : run(db);
}

/** Deletes a single checkpoint belonging to `realmId`. Returns true if deleted. */
export async function deleteCheckpoint(
  db: PrismaClient,
  realmId: string,
  checkpointId: string
): Promise<boolean> {
  const res = await db.mapCheckpoint.deleteMany({ where: { id: checkpointId, realmId } });
  return res.count > 0;
}

/** Restores a checkpoint onto `realmId` as one guarded, revertable History entry; nations linked since stay linked. */
export async function restoreCheckpoint(
  db: PrismaClient,
  realmId: string,
  checkpointId: string,
  userId: string
): Promise<{ changeId: string | null; touchedCount: number; name: string } | null> {
  const cp = await db.mapCheckpoint.findFirst({
    where: { id: checkpointId, realmId },
    select: { id: true, name: true, snapshot: true },
  });
  if (!cp) return null;
  const snapshot = parseRealmSnapshot(cp.snapshot);
  const applied = await applySnapshotToRealm(db, realmId, snapshot, {
    userId,
    kind: "checkpoint-restored",
    summary: `Restored checkpoint "${cp.name}"`,
  });
  return { changeId: applied.changeId, touchedCount: applied.touchedCount, name: cp.name };
}

/** Compares a saved checkpoint against the realm's live map right now. */
export async function compareWithCheckpoint(
  db: PrismaClient,
  realmId: string,
  checkpointId: string
): Promise<CompareMapResult | null> {
  const cp = await db.mapCheckpoint.findFirst({
    where: { id: checkpointId, realmId },
    select: { name: true, snapshot: true, createdAt: true },
  });
  if (!cp) return null;
  const older = parseRealmSnapshot(cp.snapshot);
  const live = await captureRealmSnapshot(db, realmId);
  return {
    label: cp.name,
    comparedAt: cp.createdAt.toISOString(),
    diff: diffSnapshots(older, live),
  };
}

function rowToLayer(raw: Prisma.JsonObject): SnapshotLayerRow | null {
  if (typeof raw.layerType !== "string" || typeof raw.featureId !== "string") return null;
  if (raw.isActive === false) return null;
  return {
    layerType: raw.layerType,
    featureId: raw.featureId,
    geometry: raw.geometry ?? null,
    properties: raw.properties ?? {},
    countryId: typeof raw.countryId === "string" ? raw.countryId : null,
    displayName: typeof raw.displayName === "string" ? raw.displayName : null,
    areaSqKm: typeof raw.areaSqKm === "number" ? raw.areaSqKm : null,
    centroid: raw.centroid ?? null,
    boundingBox: raw.boundingBox ?? null,
    neighbors: raw.neighbors ?? null,
    isActive: true,
  };
}

function rowToLabel(id: string, raw: Prisma.JsonObject): SnapshotLabelRow | null {
  if (typeof raw.text !== "string" || typeof raw.labelType !== "string") return null;
  if (raw.countryId !== null && raw.countryId !== undefined) return null;
  return {
    sourceId: id,
    text: raw.text,
    labelType: raw.labelType,
    coordinates: raw.coordinates ?? [0, 0],
    fontSize: typeof raw.fontSize === "number" ? raw.fontSize : 14,
    color: typeof raw.color === "string" ? raw.color : "#374151",
    rotation: typeof raw.rotation === "number" ? raw.rotation : 0,
    letterSpacing: typeof raw.letterSpacing === "number" ? raw.letterSpacing : 0,
    fontWeight: typeof raw.fontWeight === "string" ? raw.fontWeight : "normal",
    fontStyle: typeof raw.fontStyle === "string" ? raw.fontStyle : "normal",
    opacity: typeof raw.opacity === "number" ? raw.opacity : 1,
    minZoom: typeof raw.minZoom === "number" ? raw.minZoom : 4,
    maxZoom: typeof raw.maxZoom === "number" ? raw.maxZoom : 18,
    wikiPageTitle: typeof raw.wikiPageTitle === "string" ? raw.wikiPageTitle : null,
    wikiSource: typeof raw.wikiSource === "string" ? raw.wikiSource : null,
    metadata: raw.metadata ?? null,
  };
}

function rowToRiver(id: string, raw: Prisma.JsonObject): SnapshotRiverRow | null {
  if (typeof raw.name !== "string") return null;
  if (raw.countryId !== null && raw.countryId !== undefined) return null;
  return {
    sourceId: id,
    name: raw.name,
    geometry: raw.geometry ?? null,
    lengthKm: typeof raw.lengthKm === "number" ? raw.lengthKm : null,
    wikiPageTitle: typeof raw.wikiPageTitle === "string" ? raw.wikiPageTitle : null,
    wikiSource: typeof raw.wikiSource === "string" ? raw.wikiSource : null,
    editableByOwner: raw.editableByOwner !== false,
  };
}

function rowToLake(id: string, raw: Prisma.JsonObject): SnapshotLakeRow | null {
  if (typeof raw.name !== "string") return null;
  if (raw.countryId !== null && raw.countryId !== undefined) return null;
  return {
    sourceId: id,
    name: raw.name,
    geometry: raw.geometry ?? null,
    areaSqKm: typeof raw.areaSqKm === "number" ? raw.areaSqKm : null,
    maxDepthM: typeof raw.maxDepthM === "number" ? raw.maxDepthM : null,
    wikiPageTitle: typeof raw.wikiPageTitle === "string" ? raw.wikiPageTitle : null,
    wikiSource: typeof raw.wikiSource === "string" ? raw.wikiSource : null,
    editableByOwner: raw.editableByOwner !== false,
  };
}

function rowToRoute(id: string, raw: Prisma.JsonObject): SnapshotRouteRow | null {
  if (typeof raw.routeType !== "string") return null;
  if (raw.countryId !== null && raw.countryId !== undefined) return null;
  return {
    sourceId: id,
    routeType: raw.routeType,
    name: typeof raw.name === "string" ? raw.name : null,
    geometry: raw.geometry ?? null,
    stops: raw.stops ?? null,
    properties: raw.properties ?? null,
    isInternational: raw.isInternational === true,
    status: typeof raw.status === "string" ? raw.status : "operational",
    builtYear: typeof raw.builtYear === "number" ? raw.builtYear : null,
    capacity: typeof raw.capacity === "number" ? raw.capacity : null,
    costBillion: typeof raw.costBillion === "number" ? raw.costBillion : null,
    terrainDifficulty: typeof raw.terrainDifficulty === "number" ? raw.terrainDifficulty : null,
    lengthKm: typeof raw.lengthKm === "number" ? raw.lengthKm : null,
    speedKmh: typeof raw.speedKmh === "number" ? raw.speedKmh : null,
  };
}

const RECONSTRUCT_BATCH_SIZE = 100;
const RECONSTRUCT_MAX_BATCHES = 50;

/**
 * Reconstructs the realm map as of `targetDate` by rolling back ALL `MapChangeLog` entries
 * (including reverts and redos) written after `targetDate` in keyset-paginated batches of 100 rows
 * so large history payloads are applied incrementally and never buffered into RAM all at once.
 */
export async function reconstructSnapshotAtDate(
  db: PrismaClient,
  realmId: string,
  targetDate: Date
): Promise<RealmMapSnapshot> {
  const [liveLayers, liveLabels, liveRivers, liveLakes, liveRoutes] = await Promise.all([
    db.mapLayer.findMany({ where: { realmId, isActive: true }, take: 50_000 }),
    db.mapLabel.findMany({
      where: { realmId, countryId: null, status: "approved" },
      take: 10_000,
    }),
    typeof db.namedRiver?.findMany === "function"
      ? db.namedRiver.findMany({
          where: { realmId, countryId: null, status: "approved" },
          take: 10_000,
        })
      : Promise.resolve([]),
    typeof db.namedLake?.findMany === "function"
      ? db.namedLake.findMany({
          where: { realmId, countryId: null, status: "approved" },
          take: 10_000,
        })
      : Promise.resolve([]),
    typeof db.transportRoute?.findMany === "function"
      ? db.transportRoute.findMany({ where: { realmId, countryId: null }, take: 10_000 })
      : Promise.resolve([]),
  ]);

  const layersById = new Map<string, SnapshotLayerRow>();
  for (const r of liveLayers) {
    const parsed = rowToLayer(r as unknown as Prisma.JsonObject);
    if (parsed) layersById.set(r.id, parsed);
  }
  const labelsById = new Map<string, SnapshotLabelRow>();
  for (const r of liveLabels) {
    const parsed = rowToLabel(r.id, r as unknown as Prisma.JsonObject);
    if (parsed) labelsById.set(r.id, parsed);
  }
  const riversById = new Map<string, SnapshotRiverRow>();
  for (const r of liveRivers) {
    const parsed = rowToRiver(r.id, r as unknown as Prisma.JsonObject);
    if (parsed) riversById.set(r.id, parsed);
  }
  const lakesById = new Map<string, SnapshotLakeRow>();
  for (const r of liveLakes) {
    const parsed = rowToLake(r.id, r as unknown as Prisma.JsonObject);
    if (parsed) lakesById.set(r.id, parsed);
  }
  const routesById = new Map<string, SnapshotRouteRow>();
  for (const r of liveRoutes) {
    const parsed = rowToRoute(r.id, r as unknown as Prisma.JsonObject);
    if (parsed) routesById.set(r.id, parsed);
  }

  let cursor: { id: string; createdAt: Date } | null = null;
  const seenIds = new Set<string>();
  for (let page = 0; page < RECONSTRUCT_MAX_BATCHES; page++) {
    const batch: Array<{ id: string; createdAt: Date; before: Prisma.JsonValue }> =
      await db.mapChangeLog.findMany({
        where: cursor
          ? {
              realmId,
              AND: [
                { createdAt: { gt: targetDate } },
                {
                  OR: [
                    { createdAt: { lt: cursor.createdAt } },
                    { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                  ],
                },
              ],
            }
          : { realmId, createdAt: { gt: targetDate } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: RECONSTRUCT_BATCH_SIZE,
        select: { id: true, createdAt: true, before: true },
      });
    if (batch.length === 0) break;

    let appliedInBatch = 0;
    for (const entry of batch) {
      const entryId = typeof entry.id === "string" ? entry.id : `anon-${page}-${appliedInBatch}`;
      if (seenIds.has(entryId)) continue;
      seenIds.add(entryId);
      appliedInBatch++;
      if (!entry.before || typeof entry.before !== "object" || Array.isArray(entry.before))
        continue;
      const before = entry.before as Record<string, Prisma.JsonObject | null>;
      for (const [k, row] of Object.entries(before)) {
        if (k.startsWith("MapLayer:")) {
          const id = k.slice("MapLayer:".length);
          const parsed = row ? rowToLayer(row) : null;
          if (parsed) layersById.set(id, parsed);
          else layersById.delete(id);
        } else if (k.startsWith("MapLabel:")) {
          const id = k.slice("MapLabel:".length);
          const parsed = row ? rowToLabel(id, row) : null;
          if (parsed) labelsById.set(id, parsed);
          else labelsById.delete(id);
        } else if (k.startsWith("NamedRiver:")) {
          const id = k.slice("NamedRiver:".length);
          const parsed = row ? rowToRiver(id, row) : null;
          if (parsed) riversById.set(id, parsed);
          else riversById.delete(id);
        } else if (k.startsWith("NamedLake:")) {
          const id = k.slice("NamedLake:".length);
          const parsed = row ? rowToLake(id, row) : null;
          if (parsed) lakesById.set(id, parsed);
          else lakesById.delete(id);
        } else if (k.startsWith("TransportRoute:")) {
          const id = k.slice("TransportRoute:".length);
          const parsed = row ? rowToRoute(id, row) : null;
          if (parsed) routesById.set(id, parsed);
          else routesById.delete(id);
        }
      }
    }

    if (batch.length < RECONSTRUCT_BATCH_SIZE || appliedInBatch === 0) break;
    const last: (typeof batch)[number] = batch[batch.length - 1]!;
    if (typeof last.id !== "string" || !(last.createdAt instanceof Date)) break;
    cursor = { id: last.id, createdAt: last.createdAt };
  }

  return {
    version: 1,
    capturedAt: targetDate.toISOString(),
    layers: [...layersById.values()],
    labels: [...labelsById.values()],
    realmRivers: [...riversById.values()],
    realmLakes: [...lakesById.values()],
    realmRoutes: [...routesById.values()],
  };
}

/** Compares the realm's map as of `targetDate` against today's live map. */
export async function compareWithDate(
  db: PrismaClient,
  realmId: string,
  targetDate: Date
): Promise<CompareMapResult> {
  const [historical, live] = await Promise.all([
    reconstructSnapshotAtDate(db, realmId, targetDate),
    captureRealmSnapshot(db, realmId),
  ]);
  const iso = targetDate.toISOString().slice(0, 10);
  return {
    label: `Since ${iso}`,
    comparedAt: targetDate.toISOString(),
    diff: diffSnapshots(historical, live),
  };
}
