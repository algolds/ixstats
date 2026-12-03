/**
 * Realm map snapshot engine (Batch 2: Drafts and checkpoints).
 *
 * Captures every active `MapLayer` and approved realm `MapLabel` for a realm, clones snapshots into a hidden
 * `map_draft` realm, and applies a target snapshot onto a live realm as ONE revertable `MapChangeLog` entry.
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { snapshotRows, type RowRef } from "./map-change-log";

const { DbNull } = Prisma;

export interface SnapshotLayerRow {
  layerType: string;
  featureId: string;
  geometry: Prisma.JsonValue;
  properties: Prisma.JsonValue;
  countryId: string | null;
  displayName: string | null;
  areaSqKm: number | null;
  centroid: Prisma.JsonValue | null;
  boundingBox: Prisma.JsonValue | null;
  neighbors: Prisma.JsonValue | null;
  isActive: boolean;
}

export interface SnapshotLabelRow {
  /** Logical id across base/live/draft (the live label's id, carried in `metadata.sourceLabelId` inside drafts). */
  sourceId: string;
  text: string;
  labelType: string;
  coordinates: Prisma.JsonValue;
  fontSize: number;
  color: string;
  rotation: number;
  letterSpacing: number;
  fontWeight: string;
  fontStyle: string;
  opacity: number;
  minZoom: number;
  maxZoom: number;
  wikiPageTitle: string | null;
  wikiSource: string | null;
  metadata: Prisma.JsonValue | null;
}

export interface RealmMapSnapshot {
  version: 1;
  capturedAt: string;
  layers: SnapshotLayerRow[];
  labels: SnapshotLabelRow[];
}

export interface SnapshotSummary {
  layerCount: number;
  nationCount: number;
  labelCount: number;
}

type Db = PrismaClient | Prisma.TransactionClient;

const toJsonValue = <T extends Prisma.JsonValue>(value: T): T =>
  JSON.parse(JSON.stringify(value)) as T;

const nullableJson = (value: Prisma.JsonValue | null | undefined) =>
  value === null || value === undefined ? DbNull : (value as Prisma.InputJsonValue);

const layerNaturalKey = (row: Pick<SnapshotLayerRow, "layerType" | "featureId">) =>
  `${row.layerType}:${row.featureId}`;

/** Extracts the logical label id (preserving sourceLabelId on draft copies, stripping it from user metadata). */
function labelSourceId(row: { id: string; metadata: Prisma.JsonValue | null }): string {
  if (row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)) {
    const src = (row.metadata as Record<string, Prisma.JsonValue>).sourceLabelId;
    if (typeof src === "string" && src.length > 0) return src;
  }
  return row.id;
}

/** Strips internal `sourceLabelId` tracking key from label metadata before comparing or writing live rows. */
function cleanLabelMetadata(meta: Prisma.JsonValue | null): Prisma.JsonValue | null {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return meta;
  const copy = { ...(meta as Record<string, Prisma.JsonValue>) };
  delete copy.sourceLabelId;
  return Object.keys(copy).length > 0 ? copy : null;
}

/** Adds `sourceLabelId` into metadata for draft copies so three-way merge tracks edits back to the live label. */
function draftLabelMetadata(meta: Prisma.JsonValue | null, sourceId: string): Prisma.InputJsonValue {
  const base =
    meta && typeof meta === "object" && !Array.isArray(meta)
      ? { ...(meta as Record<string, Prisma.JsonValue>) }
      : {};
  return { ...base, sourceLabelId: sourceId } as Prisma.InputJsonValue;
}

export function summarizeSnapshot(snapshot: RealmMapSnapshot): SnapshotSummary {
  return {
    layerCount: snapshot.layers.length,
    nationCount: snapshot.layers.filter((l) => l.layerType === "political").length,
    labelCount: snapshot.labels.length,
  };
}

/** Validates and parses a stored JSON snapshot (from `MapCheckpoint.snapshot` or `MapDraft.baseSnapshot`). */
export function parseRealmSnapshot(raw: Prisma.JsonValue): RealmMapSnapshot {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { version: 1, capturedAt: new Date(0).toISOString(), layers: [], labels: [] };
  }
  const obj = raw as Record<string, Prisma.JsonValue>;
  return {
    version: 1,
    capturedAt: typeof obj.capturedAt === "string" ? obj.capturedAt : new Date(0).toISOString(),
    layers: Array.isArray(obj.layers) ? (obj.layers as unknown as SnapshotLayerRow[]) : [],
    labels: Array.isArray(obj.labels) ? (obj.labels as unknown as SnapshotLabelRow[]) : [],
  };
}

const MAX_SNAPSHOT_LAYERS = 50_000;
const MAX_SNAPSHOT_LABELS = 10_000;

/** Captures a full point-in-time snapshot of a realm's active map layers and realm labels. */
export async function captureRealmSnapshot(db: Db, realmId: string): Promise<RealmMapSnapshot> {
  const [layers, labels] = await Promise.all([
    db.mapLayer.findMany({
      where: { realmId, isActive: true },
      orderBy: [{ layerType: "asc" }, { featureId: "asc" }],
      take: MAX_SNAPSHOT_LAYERS,
      select: {
        layerType: true,
        featureId: true,
        geometry: true,
        properties: true,
        countryId: true,
        displayName: true,
        areaSqKm: true,
        centroid: true,
        boundingBox: true,
        neighbors: true,
        isActive: true,
      },
    }),
    db.mapLabel.findMany({
      where: { realmId, countryId: null, status: "approved" },
      orderBy: { id: "asc" },
      take: MAX_SNAPSHOT_LABELS,
      select: {
        id: true,
        text: true,
        labelType: true,
        coordinates: true,
        fontSize: true,
        color: true,
        rotation: true,
        letterSpacing: true,
        fontWeight: true,
        fontStyle: true,
        opacity: true,
        minZoom: true,
        maxZoom: true,
        wikiPageTitle: true,
        wikiSource: true,
        metadata: true,
      },
    }),
  ]);

  return {
    version: 1,
    capturedAt: new Date().toISOString(),
    layers: layers.map((l) => ({
      layerType: l.layerType,
      featureId: l.featureId,
      geometry: toJsonValue(l.geometry),
      properties: toJsonValue(l.properties),
      countryId: l.countryId,
      displayName: l.displayName,
      areaSqKm: l.areaSqKm,
      centroid: l.centroid ? toJsonValue(l.centroid) : null,
      boundingBox: l.boundingBox ? toJsonValue(l.boundingBox) : null,
      neighbors: l.neighbors ? toJsonValue(l.neighbors) : null,
      isActive: l.isActive,
    })),
    labels: labels.map((lb) => ({
      sourceId: labelSourceId(lb),
      text: lb.text,
      labelType: lb.labelType,
      coordinates: toJsonValue(lb.coordinates),
      fontSize: lb.fontSize,
      color: lb.color,
      rotation: lb.rotation,
      letterSpacing: lb.letterSpacing,
      fontWeight: lb.fontWeight,
      fontStyle: lb.fontStyle,
      opacity: lb.opacity,
      minZoom: lb.minZoom,
      maxZoom: lb.maxZoom,
      wikiPageTitle: lb.wikiPageTitle,
      wikiSource: lb.wikiSource,
      metadata: cleanLabelMetadata(lb.metadata ? toJsonValue(lb.metadata) : null),
    })),
  };
}

/** Clones a snapshot into a newly-created hidden draft realm (`targetRealmId`). */
export async function cloneSnapshotToRealm(
  tx: Db,
  targetRealmId: string,
  snapshot: RealmMapSnapshot,
  submittedBy: string
): Promise<void> {
  if (snapshot.layers.length > 0) {
    await tx.mapLayer.createMany({
      data: snapshot.layers.map((l) => ({
        realmId: targetRealmId,
        layerType: l.layerType,
        featureId: l.featureId,
        geometry: l.geometry as Prisma.InputJsonValue,
        properties: l.properties as Prisma.InputJsonValue,
        countryId: l.countryId,
        displayName: l.displayName,
        areaSqKm: l.areaSqKm,
        centroid: nullableJson(l.centroid),
        boundingBox: nullableJson(l.boundingBox),
        neighbors: nullableJson(l.neighbors),
        isActive: l.isActive,
      })),
    });
  }
  if (snapshot.labels.length > 0) {
    await tx.mapLabel.createMany({
      data: snapshot.labels.map((lb) => ({
        realmId: targetRealmId,
        countryId: null,
        text: lb.text,
        labelType: lb.labelType,
        coordinates: lb.coordinates as Prisma.InputJsonValue,
        fontSize: lb.fontSize,
        color: lb.color,
        rotation: lb.rotation,
        letterSpacing: lb.letterSpacing,
        fontWeight: lb.fontWeight,
        fontStyle: lb.fontStyle,
        opacity: lb.opacity,
        minZoom: lb.minZoom,
        maxZoom: lb.maxZoom,
        wikiPageTitle: lb.wikiPageTitle,
        wikiSource: lb.wikiSource,
        metadata: draftLabelMetadata(lb.metadata, lb.sourceId),
        status: "approved",
        submittedBy,
      })),
    });
  }
}

export interface ApplySnapshotMeta {
  userId: string;
  kind: "draft-published" | "checkpoint-restored";
  summary: string;
  /** When the live map this result was computed from was read (a publish reads it before merging) */
  liveReadAt?: Date;
}

export class LiveMapChangedError extends Error {
  constructor() {
    super("The live map changed while this was being applied. Review it again and retry.");
  }
}

export interface ApplySnapshotResult {
  changeId: string | null;
  touchedCount: number;
  countryIds: string[];
}

function stableJson(value: Prisma.JsonValue | null | undefined): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((value as Prisma.JsonObject)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

function layerChanged(existing: SnapshotLayerRow, target: SnapshotLayerRow): boolean {
  return stableJson(existing as unknown as Prisma.JsonObject) !== stableJson(target as unknown as Prisma.JsonObject);
}

function labelChanged(existing: SnapshotLabelRow, target: SnapshotLabelRow): boolean {
  return stableJson(existing as unknown as Prisma.JsonObject) !== stableJson(target as unknown as Prisma.JsonObject);
}

/** Batched snapshot of MapLayer & MapLabel rows (avoids N+1 findUnique calls on large realms). */
async function snapshotMapRowsBatched(
  tx: Db,
  refs: readonly RowRef[]
): Promise<Record<string, Prisma.JsonObject | null>> {
  const layerIds = refs.filter((r) => r.table === "MapLayer").map((r) => r.id);
  const labelIds = refs.filter((r) => r.table === "MapLabel").map((r) => r.id);
  const otherRefs = refs.filter((r) => r.table !== "MapLayer" && r.table !== "MapLabel");

  const out: Record<string, Prisma.JsonObject | null> = {};
  for (const r of refs) out[`${r.table}:${r.id}`] = null;

  const [layers, labels, others] = await Promise.all([
    layerIds.length > 0 && typeof tx.mapLayer?.findMany === "function"
      ? tx.mapLayer.findMany({ where: { id: { in: layerIds } }, take: layerIds.length })
      : Promise.resolve(null),
    labelIds.length > 0 && typeof tx.mapLabel?.findMany === "function"
      ? tx.mapLabel.findMany({ where: { id: { in: labelIds } }, take: labelIds.length })
      : Promise.resolve(null),
    otherRefs.length > 0 ? snapshotRows(tx, otherRefs) : Promise.resolve({}),
  ]);

  if (layers) {
    for (const row of layers) {
      out[`MapLayer:${row.id}`] = toJsonValue(row as unknown as Prisma.JsonObject);
    }
  } else if (layerIds.length > 0) {
    Object.assign(
      out,
      await snapshotRows(
        tx,
        layerIds.map((id) => ({ table: "MapLayer" as const, id }))
      )
    );
  }
  if (labels) {
    for (const row of labels) {
      out[`MapLabel:${row.id}`] = toJsonValue(row as unknown as Prisma.JsonObject);
    }
  } else if (labelIds.length > 0) {
    Object.assign(
      out,
      await snapshotRows(
        tx,
        labelIds.map((id) => ({ table: "MapLabel" as const, id }))
      )
    );
  }
  Object.assign(out, others);
  return out;
}

/**
 * Applies `target` snapshot onto `realmId` in one transaction and records ONE revertable `MapChangeLog` entry
 * covering every created, updated, or deleted `MapLayer` and realm `MapLabel`. Syncs touched `Country` rows and
 * invalidates the realm map cache.
 */
export async function applySnapshotToRealm(
  db: PrismaClient,
  realmId: string,
  target: RealmMapSnapshot,
  meta: ApplySnapshotMeta
): Promise<ApplySnapshotResult> {
  const liveReadAt = meta.liveReadAt ?? new Date();
  // Load ALL MapLayer rows (including `isActive: false`) so restoring a previously deactivated
  // `(realmId, layerType, featureId)` reactivates/updates it instead of hitting P2002 unique violations.
  const [allRealmLayers, liveLabels] = await Promise.all([
    db.mapLayer.findMany({ where: { realmId }, take: MAX_SNAPSHOT_LAYERS }),
    db.mapLabel.findMany({
      where: { realmId, countryId: null, status: "approved" },
      take: MAX_SNAPSHOT_LABELS,
    }),
  ]);

  const liveLayerByKey = new Map(allRealmLayers.map((r) => [layerNaturalKey(r), r]));
  const targetLayerByKey = new Map(target.layers.map((r) => [layerNaturalKey(r), r]));
  const liveLabelById = new Map(liveLabels.map((r) => [r.id, r]));
  const targetLabelById = new Map(target.labels.map((r) => [r.sourceId, r]));

  const layersToUpdate: Array<{ id: string; data: SnapshotLayerRow }> = [];
  const layersToCreate: SnapshotLayerRow[] = [];
  const layersToDelete: Array<{ id: string; countryId: string | null }> = [];
  const touchedCountries = new Set<string>();

  for (const [k, next] of targetLayerByKey) {
    const cur = liveLayerByKey.get(k);
    if (!cur) {
      layersToCreate.push(next);
      if (next.countryId) touchedCountries.add(next.countryId);
      continue;
    }
    const curNorm: SnapshotLayerRow = {
      layerType: cur.layerType,
      featureId: cur.featureId,
      geometry: cur.geometry,
      properties: cur.properties,
      countryId: cur.countryId,
      displayName: cur.displayName,
      areaSqKm: cur.areaSqKm,
      centroid: cur.centroid,
      boundingBox: cur.boundingBox,
      neighbors: cur.neighbors,
      isActive: cur.isActive,
    };
    if (!cur.isActive || layerChanged(curNorm, next)) {
      layersToUpdate.push({ id: cur.id, data: { ...next, isActive: true } });
      if (cur.countryId) touchedCountries.add(cur.countryId);
      if (next.countryId) touchedCountries.add(next.countryId);
    }
  }
  for (const [k, cur] of liveLayerByKey) {
    if (cur.isActive && !targetLayerByKey.has(k)) {
      layersToDelete.push({ id: cur.id, countryId: cur.countryId });
      if (cur.countryId) touchedCountries.add(cur.countryId);
    }
  }

  const labelsToUpdate: Array<{ id: string; data: SnapshotLabelRow }> = [];
  const labelsToCreate: SnapshotLabelRow[] = [];
  const labelsToDelete: string[] = [];

  for (const [id, next] of targetLabelById) {
    const cur = liveLabelById.get(id);
    if (!cur) {
      labelsToCreate.push(next);
      continue;
    }
    const curNorm: SnapshotLabelRow = {
      sourceId: cur.id,
      text: cur.text,
      labelType: cur.labelType,
      coordinates: cur.coordinates,
      fontSize: cur.fontSize,
      color: cur.color,
      rotation: cur.rotation,
      letterSpacing: cur.letterSpacing,
      fontWeight: cur.fontWeight,
      fontStyle: cur.fontStyle,
      opacity: cur.opacity,
      minZoom: cur.minZoom,
      maxZoom: cur.maxZoom,
      wikiPageTitle: cur.wikiPageTitle,
      wikiSource: cur.wikiSource,
      metadata: cleanLabelMetadata(cur.metadata),
    };
    if (labelChanged(curNorm, next)) labelsToUpdate.push({ id: cur.id, data: next });
  }
  for (const [id] of liveLabelById) {
    if (!targetLabelById.has(id)) labelsToDelete.push(id);
  }

  const existingTouches: RowRef[] = [
    ...layersToUpdate.map((l): RowRef => ({ table: "MapLayer", id: l.id })),
    ...layersToDelete.map((l): RowRef => ({ table: "MapLayer", id: l.id })),
    ...labelsToUpdate.map((lb): RowRef => ({ table: "MapLabel", id: lb.id })),
    ...labelsToDelete.map((id): RowRef => ({ table: "MapLabel", id })),
  ];

  const totalOps =
    existingTouches.length + layersToCreate.length + labelsToCreate.length;
  if (totalOps === 0) {
    return { changeId: null, touchedCount: 0, countryIds: [] };
  }

  const changeId = await db.$transaction(
    async (tx) => {
      if (typeof tx.$executeRaw === "function") {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`map-snapshot:${realmId}`}))`;
      }
      // An edit saved since the live map was read would be overwritten without a conflict: refuse instead.
      // ponytail: catches edits and adds (updatedAt), not a row deleted meanwhile
      const changedSince = await Promise.all([
        tx.mapLayer.count({ where: { realmId, updatedAt: { gt: liveReadAt } } }),
        tx.mapLabel.count({ where: { realmId, countryId: null, updatedAt: { gt: liveReadAt } } }),
      ]);
      if (changedSince[0] + changedSince[1] > 0) throw new LiveMapChangedError();
      const before = await snapshotMapRowsBatched(tx, existingTouches);
      const createdRefs: RowRef[] = [];

      if (layersToDelete.length > 0) {
        if (typeof tx.mapLayer.deleteMany === "function") {
          await tx.mapLayer.deleteMany({
            where: { id: { in: layersToDelete.map((d) => d.id) }, realmId },
          });
        } else {
          for (const del of layersToDelete) {
            await tx.mapLayer.delete({ where: { id: del.id } });
          }
        }
      }
      for (const upd of layersToUpdate) {
        await tx.mapLayer.update({
          where: { id: upd.id },
          data: {
            geometry: upd.data.geometry as Prisma.InputJsonValue,
            properties: upd.data.properties as Prisma.InputJsonValue,
            countryId: upd.data.countryId,
            displayName: upd.data.displayName,
            areaSqKm: upd.data.areaSqKm,
            centroid: nullableJson(upd.data.centroid),
            boundingBox: nullableJson(upd.data.boundingBox),
            neighbors: nullableJson(upd.data.neighbors),
            isActive: upd.data.isActive,
          },
        });
      }
      for (const row of layersToCreate) {
        const created = await tx.mapLayer.create({
          select: { id: true },
          data: {
            realmId,
            layerType: row.layerType,
            featureId: row.featureId,
            geometry: row.geometry as Prisma.InputJsonValue,
            properties: row.properties as Prisma.InputJsonValue,
            countryId: row.countryId,
            displayName: row.displayName,
            areaSqKm: row.areaSqKm,
            centroid: nullableJson(row.centroid),
            boundingBox: nullableJson(row.boundingBox),
            neighbors: nullableJson(row.neighbors),
            isActive: row.isActive,
          },
        });
        createdRefs.push({ table: "MapLayer", id: created.id });
      }

      if (labelsToDelete.length > 0) {
        if (typeof tx.mapLabel.deleteMany === "function") {
          await tx.mapLabel.deleteMany({ where: { id: { in: labelsToDelete }, realmId } });
        } else {
          for (const id of labelsToDelete) {
            await tx.mapLabel.delete({ where: { id } });
          }
        }
      }
      for (const upd of labelsToUpdate) {
        await tx.mapLabel.update({
          where: { id: upd.id },
          data: {
            text: upd.data.text,
            labelType: upd.data.labelType,
            coordinates: upd.data.coordinates as Prisma.InputJsonValue,
            fontSize: upd.data.fontSize,
            color: upd.data.color,
            rotation: upd.data.rotation,
            letterSpacing: upd.data.letterSpacing,
            fontWeight: upd.data.fontWeight,
            fontStyle: upd.data.fontStyle,
            opacity: upd.data.opacity,
            minZoom: upd.data.minZoom,
            maxZoom: upd.data.maxZoom,
            wikiPageTitle: upd.data.wikiPageTitle,
            wikiSource: upd.data.wikiSource,
            metadata: nullableJson(cleanLabelMetadata(upd.data.metadata)),
          },
        });
      }

      // Check which candidate label sourceIds are free across realms so restoring a deleted label keeps its id.
      const candidateLabelIds = labelsToCreate
        .map((lb) => lb.sourceId)
        .filter((id) => typeof id === "string" && id.length > 0);
      const occupiedLabelIds = new Set(
        candidateLabelIds.length > 0 && typeof tx.mapLabel.findMany === "function"
          ? (
              await tx.mapLabel.findMany({
                where: { id: { in: candidateLabelIds } },
                select: { id: true },
              })
            ).map((r) => r.id)
          : []
      );
      for (const lb of labelsToCreate) {
        const reuseId =
          lb.sourceId && !occupiedLabelIds.has(lb.sourceId) ? lb.sourceId : undefined;
        if (reuseId) occupiedLabelIds.add(reuseId);
        const created = await tx.mapLabel.create({
          select: { id: true },
          data: {
            ...(reuseId ? { id: reuseId } : {}),
            realmId,
            countryId: null,
            text: lb.text,
            labelType: lb.labelType,
            coordinates: lb.coordinates as Prisma.InputJsonValue,
            fontSize: lb.fontSize,
            color: lb.color,
            rotation: lb.rotation,
            letterSpacing: lb.letterSpacing,
            fontWeight: lb.fontWeight,
            fontStyle: lb.fontStyle,
            opacity: lb.opacity,
            minZoom: lb.minZoom,
            maxZoom: lb.maxZoom,
            wikiPageTitle: lb.wikiPageTitle,
            wikiSource: lb.wikiSource,
            metadata: nullableJson(cleanLabelMetadata(lb.metadata)),
            status: "approved",
            submittedBy: meta.userId,
          },
        });
        createdRefs.push({ table: "MapLabel", id: created.id });
      }

      const allRefs = [...existingTouches, ...createdRefs];
      for (const c of createdRefs) before[`${c.table}:${c.id}`] = null;
      const after = await snapshotMapRowsBatched(tx, allRefs);

      const log = await tx.mapChangeLog.create({
        select: { id: true },
        data: {
          realmId,
          userId: meta.userId,
          countryId: null,
          kind: meta.kind,
          summary: meta.summary,
          features: allRefs.map((f) => ({ table: f.table, id: f.id })),
          before,
          after,
        },
      });
      return log.id;
    },
    { timeout: 60_000 }
  );

  const countryIds = [...touchedCountries];
  for (const cid of countryIds) {
    await syncCountryGeometryFromMapLayer(db, cid).catch((err) => {
      console.error(`[map-snapshot] syncCountryGeometryFromMapLayer failed for ${cid}:`, err);
    });
  }
  await invalidateRealmMap(db, realmId);

  return { changeId, touchedCount: totalOps, countryIds };
}
