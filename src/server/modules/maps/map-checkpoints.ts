/**
 * Realm map checkpoints (Batch 2): full snapshots capped at 10 per realm (oldest dropped),
 * guarded revertable restore, and "What changed since / Compare" against a checkpoint or date.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  applySnapshotToRealm,
  captureRealmSnapshot,
  parseRealmSnapshot,
  summarizeSnapshot,
  type RealmMapSnapshot,
  type SnapshotLabelRow,
  type SnapshotLayerRow,
  type SnapshotSummary,
} from "./map-snapshot";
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
    return { layerCount: 0, nationCount: 0, labelCount: 0 };
  }
  const o = raw as Record<string, Prisma.JsonValue>;
  return {
    layerCount: Number(o.layerCount) || 0,
    nationCount: Number(o.nationCount) || 0,
    labelCount: Number(o.labelCount) || 0,
  };
}

/** Lists a realm's checkpoints newest first (metadata only, without snapshot payloads). */
export async function listCheckpoints(db: PrismaClient, realmId: string): Promise<CheckpointMeta[]> {
  const rows = await db.mapCheckpoint.findMany({
    where: { realmId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, realmId: true, name: true, createdBy: true, summary: true, createdAt: true },
  });
  return rows.map((r) => ({ ...r, summary: parseSummary(r.summary) }));
}

/** Captures a full realm map checkpoint and prunes the oldest rows beyond `MAX_CHECKPOINTS_PER_REALM` (10). */
export async function createCheckpoint(
  db: PrismaClient,
  realmId: string,
  userId: string,
  name: string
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
      select: { id: true, realmId: true, name: true, createdBy: true, summary: true, createdAt: true },
    });

    const overflow = await client.mapCheckpoint.findMany({
      where: { realmId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: MAX_CHECKPOINTS_PER_REALM,
      select: { id: true },
    });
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

  return typeof db.$transaction === "function" ? db.$transaction((tx) => run(tx)) : run(db);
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

/** Restores a checkpoint onto `realmId` as one guarded, revertable History entry. */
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

/**
 * Reconstructs the realm map as of `targetDate` by rolling back ALL `MapChangeLog` entries
 * (including reverts and redos) written after `targetDate` in reverse chronological order.
 */
export async function reconstructSnapshotAtDate(
  db: PrismaClient,
  realmId: string,
  targetDate: Date
): Promise<RealmMapSnapshot> {
  const [liveLayers, liveLabels, entries] = await Promise.all([
    db.mapLayer.findMany({ where: { realmId, isActive: true }, take: 50_000 }),
    db.mapLabel.findMany({
      where: { realmId, countryId: null, status: "approved" },
      take: 10_000,
    }),
    db.mapChangeLog.findMany({
      where: {
        realmId,
        createdAt: { gt: targetDate },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 5000,
      select: { before: true },
    }),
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

  for (const entry of entries) {
    if (!entry.before || typeof entry.before !== "object" || Array.isArray(entry.before)) continue;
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
      }
    }
  }

  return {
    version: 1,
    capturedAt: targetDate.toISOString(),
    layers: [...layersById.values()],
    labels: [...labelsById.values()],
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
