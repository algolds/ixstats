/**
 * Realm map snapshot engine (Batch 2 + Plan 473).
 *
 * Captures every active `MapLayer`, approved realm `MapLabel`, and realm-owned `NamedRiver`, `NamedLake`,
 * and `TransportRoute` for a realm, clones snapshots into a hidden `map_draft` realm in 500-row batches,
 * and applies a target snapshot onto a live realm as ONE revertable `MapChangeLog` entry.
 */
import type { MultiPolygon, Polygon } from "geojson";
import { type Prisma, type PrismaClient } from "@prisma/client";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { calculateArea } from "~/lib/maps/border-editor";
import { broadcastMapUpdate } from "~/lib/maps/map-update-bus";
import type { RegionChange } from "~/lib/maps/region-fit";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { isDraftRealm } from "./map-draft-guard";
import { queueTerrainRebuild } from "./map-building";
import { runInChunks } from "./map-building-shared";
import { LONG_TX, snapshotRows, type RowRef } from "./map-change-log";
import { keepNewerNationLinks } from "./map-merge";
import { syncMeasuredFactsToCountry } from "./measured-facts";
import { planCountryRegions, writeRegionChanges } from "./region-fit";
import {
  assertLiveMapUnchanged,
  createLayersBatched,
  resolveExistingCountryIds,
  snapshotMapRowsBatched,
} from "./map-snapshot-db";
import {
  MAX_SNAPSHOT_LABELS,
  MAX_SNAPSHOT_LAYERS,
  SNAPSHOT_CHUNK_SIZE,
  SNAPSHOT_WRITE_BATCH,
  LiveMapChangedError,
  chunkArray,
  cleanLabelMetadata,
  draftLabelMetadata,
  labelSourceId,
  layerNaturalKey,
  nullableJson,
  parseRealmSnapshot,
  stableJson,
  summarizeSnapshot,
  toJsonValue,
  type ApplySnapshotMeta,
  type ApplySnapshotResult,
  type ExpectedLiveCounts,
  type RealmMapSnapshot,
  type SnapshotLabelRow,
  type SnapshotLakeRow,
  type SnapshotLayerRow,
  type SnapshotRiverRow,
  type SnapshotRouteRow,
  type SnapshotSummary,
} from "./map-snapshot-types";
import {
  applyWaterRoutesInTx,
  captureRealmWaterRoutes,
  cloneWaterRoutesToRealm,
  planWaterRoutesApply,
} from "./map-snapshot-water";

export {
  LiveMapChangedError,
  parseRealmSnapshot,
  summarizeSnapshot,
  type ApplySnapshotMeta,
  type ApplySnapshotResult,
  type ExpectedLiveCounts,
  type RealmMapSnapshot,
  type SnapshotLabelRow,
  type SnapshotLakeRow,
  type SnapshotLayerRow,
  type SnapshotRiverRow,
  type SnapshotRouteRow,
  type SnapshotSummary,
};

type Db = PrismaClient | Prisma.TransactionClient;
type Area = Polygon | MultiPolygon;

const asArea = (g: Prisma.JsonValue | null | undefined): Area | null => {
  const type = g && typeof g === "object" && !Array.isArray(g) ? g.type : null;
  return type === "Polygon" || type === "MultiPolygon" ? (g as unknown as Area) : null;
};

const rowChanged = (a: object, b: object) =>
  stableJson(a as unknown as Prisma.JsonObject) !== stableJson(b as unknown as Prisma.JsonObject);

/** Captures a full point-in-time snapshot of a realm's active layers, labels, and realm water/routes. */
export async function captureRealmSnapshot(db: Db, realmId: string): Promise<RealmMapSnapshot> {
  const [layers, labels, waterRoutes] = await Promise.all([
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
    captureRealmWaterRoutes(db, realmId),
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
    realmRivers: waterRoutes.realmRivers,
    realmLakes: waterRoutes.realmLakes,
    realmRoutes: waterRoutes.realmRoutes,
  };
}

/** Clones a snapshot into a newly-created hidden draft realm (`targetRealmId`) in 500-row batches. */
export async function cloneSnapshotToRealm(
  tx: Db,
  targetRealmId: string,
  snapshot: RealmMapSnapshot,
  submittedBy: string
): Promise<void> {
  for (const batch of chunkArray(snapshot.layers, SNAPSHOT_CHUNK_SIZE)) {
    await tx.mapLayer.createMany({
      data: batch.map((l) => ({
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
  for (const batch of chunkArray(snapshot.labels, SNAPSHOT_CHUNK_SIZE)) {
    await tx.mapLabel.createMany({
      data: batch.map((lb) => ({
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
  await cloneWaterRoutesToRealm(tx, targetRealmId, snapshot, submittedBy);
}

/** A layer row reduced to the columns a snapshot holds. */
const layerSnapshotRow = (row: SnapshotLayerRow): SnapshotLayerRow => ({
  layerType: row.layerType,
  featureId: row.featureId,
  geometry: row.geometry,
  properties: row.properties,
  countryId: row.countryId,
  displayName: row.displayName,
  areaSqKm: row.areaSqKm,
  centroid: row.centroid,
  boundingBox: row.boundingBox,
  neighbors: row.neighbors,
  isActive: row.isActive,
});

/** A checkpoint's layers with the nations linked since it was saved kept: their links, and shapes it never held. */
async function withNationsLinkedSince(
  tx: Db,
  realmId: string,
  saved: SnapshotLayerRow[],
  live: readonly SnapshotLayerRow[]
): Promise<SnapshotLayerRow[]> {
  const linked = live.filter((l) => l.isActive && l.layerType === "political" && l.countryId);
  const existing = await resolveExistingCountryIds(tx, realmId, new Set(linked.map((l) => l.countryId!)));
  const nations = linked.filter((l) => !existing || existing.has(l.countryId!));
  const savedKeys = new Set(saved.map(layerNaturalKey));
  const drawnSince = nations.filter((l) => !savedKeys.has(layerNaturalKey(l))).map(layerSnapshotRow);
  return keepNewerNationLinks([...saved, ...drawnSince], nations, saved);
}

/** Computes the layer, label, and water/route diff between current `tx` state and `target`. */
async function buildApplyPlan(
  tx: Db,
  realmId: string,
  target: RealmMapSnapshot,
  kind: ApplySnapshotMeta["kind"]
) {
  const [allRealmLayers, liveLabels, waterPlan] = await Promise.all([
    tx.mapLayer.findMany({ where: { realmId }, take: MAX_SNAPSHOT_LAYERS }),
    tx.mapLabel.findMany({
      where: { realmId, countryId: null, status: "approved" },
      take: MAX_SNAPSHOT_LABELS,
    }),
    planWaterRoutesApply(tx, realmId, target),
  ]);

  const liveLayerByKey = new Map(allRealmLayers.map((r) => [layerNaturalKey(r), r]));
  // A publish already merged the newer live links in; a checkpoint knows nothing of what was linked after it
  const targetLayers =
    kind === "checkpoint-restored"
      ? await withNationsLinkedSince(tx, realmId, target.layers, allRealmLayers)
      : target.layers;
  const targetLayerByKey = new Map(targetLayers.map((r) => [layerNaturalKey(r), r]));
  const liveLabelById = new Map(liveLabels.map((r) => [r.id, r]));
  const targetLabelById = new Map(target.labels.map((r) => [r.sourceId, r]));

  const layersToUpdate: Array<{ id: string; data: SnapshotLayerRow }> = [];
  const layersToCreate: SnapshotLayerRow[] = [];
  const layersToDelete: Array<{ id: string; layerType: string; countryId: string | null }> = [];
  const touchedCountries = new Set<string>();
  const politicalOutlineChanges = new Map<string, { next: Area; prev: Area | null }>();
  let terrainLayersChanged = false;

  const markPhysical = (layerType: string) => {
    if (layerType === "background" || layerType === "altitudes") terrainLayersChanged = true;
  };

  for (const [k, next] of targetLayerByKey) {
    const cur = liveLayerByKey.get(k);
    if (!cur) {
      layersToCreate.push(next);
      markPhysical(next.layerType);
      if (next.countryId) touchedCountries.add(next.countryId);
      continue;
    }
    if (!cur.isActive || rowChanged(layerSnapshotRow(cur), next)) {
      layersToUpdate.push({ id: cur.id, data: { ...next, isActive: true } });
      markPhysical(next.layerType);
      if (cur.countryId) touchedCountries.add(cur.countryId);
      if (next.countryId) touchedCountries.add(next.countryId);
      if (next.layerType === "political" && next.countryId) {
        const nextArea = asArea(next.geometry);
        if (nextArea && stableJson(cur.geometry) !== stableJson(next.geometry)) {
          politicalOutlineChanges.set(next.countryId, { next: nextArea, prev: asArea(cur.geometry) });
        }
      }
    }
  }
  for (const [k, cur] of liveLayerByKey) {
    if (cur.isActive && !targetLayerByKey.has(k)) {
      layersToDelete.push({ id: cur.id, layerType: cur.layerType, countryId: cur.countryId });
      markPhysical(cur.layerType);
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
    if (rowChanged(curNorm, next)) labelsToUpdate.push({ id: cur.id, data: next });
  }
  for (const [id] of liveLabelById) {
    if (!targetLabelById.has(id)) labelsToDelete.push(id);
  }

  const existingTouches: RowRef[] = [
    ...layersToUpdate.map((l): RowRef => ({ table: "MapLayer", id: l.id })),
    ...layersToDelete.map((l): RowRef => ({ table: "MapLayer", id: l.id })),
    ...labelsToUpdate.map((lb): RowRef => ({ table: "MapLabel", id: lb.id })),
    ...labelsToDelete.map((id): RowRef => ({ table: "MapLabel", id })),
    ...waterPlan.existingTouches,
  ];
  const totalOps =
    existingTouches.length +
    layersToCreate.length +
    labelsToCreate.length +
    waterPlan.totalOps -
    waterPlan.existingTouches.length;

  return {
    layersToUpdate,
    layersToCreate,
    layersToDelete,
    labelsToUpdate,
    labelsToCreate,
    labelsToDelete,
    waterPlan,
    existingTouches,
    totalOps,
    touchedCountries,
    politicalOutlineChanges,
    terrainLayersChanged,
    readCounts: {
      allLayers: allRealmLayers.length,
      activeLayers: allRealmLayers.filter((l) => l.isActive).length,
      labels: liveLabels.length,
      rivers: waterPlan.liveCounts.rivers,
      lakes: waterPlan.liveCounts.lakes,
      routes: waterPlan.liveCounts.routes,
    },
  };
}

type OutlineChanges = Awaited<ReturnType<typeof buildApplyPlan>>["politicalOutlineChanges"];

interface RegionRefits {
  changes: RegionChange[];
  outlines: string;
  plannedAt: Date;
}

const outlinesKey = (outlines: OutlineChanges) => JSON.stringify([...outlines]);

/**
 * The region changes the nations' new outlines imply. Planned before the transaction: refitting a whole realm can take
 * longer than a transaction may. A nation whose regions can't be planned is skipped.
 */
async function planRegionRefits(
  db: PrismaClient,
  realmId: string,
  target: RealmMapSnapshot,
  kind: ApplySnapshotMeta["kind"]
): Promise<RegionRefits> {
  const plannedAt = new Date();
  const { politicalOutlineChanges: outlines } = await buildApplyPlan(db, realmId, target, kind);
  const nations = await resolveExistingCountryIds(db, realmId, new Set(outlines.keys()));
  const changes: RegionChange[] = [];
  for (const [countryId, { next, prev }] of outlines) {
    if (nations && !nations.has(countryId)) continue;
    try {
      changes.push(...(await planCountryRegions(db, countryId, next, prev)));
    } catch (err) {
      console.error(`[map-snapshot] region refit failed for ${countryId}:`, err);
    }
  }
  return { changes: changes.filter((c) => c.geometry), outlines: outlinesKey(outlines), plannedAt };
}

/** The planned regions as they are now; throws when a border or one of them changed after the refit was planned. */
async function readRefitRegions(
  tx: Db,
  refits: RegionRefits,
  refs: readonly RowRef[],
  outlines: OutlineChanges
): Promise<Awaited<ReturnType<typeof snapshotRows>>> {
  const rows = await snapshotRows(tx, refs);
  const edited = Object.values(rows).some(
    (row) => !row || (typeof row.updatedAt === "string" && new Date(row.updatedAt) > refits.plannedAt)
  );
  if (edited || refits.outlines !== outlinesKey(outlines)) throw new LiveMapChangedError();
  return rows;
}

/**
 * Applies `target` snapshot onto `realmId` in one transaction and records ONE revertable `MapChangeLog` entry
 * covering every created, updated, or deleted `MapLayer`, realm `MapLabel`, realm river/lake/route, and every region the
 * new outlines refit. Syncs touched `Country` rows, invalidates cache, broadcasts SSE, and queues terrain rebuilds.
 */
export async function applySnapshotToRealm(
  db: PrismaClient,
  realmId: string,
  target: RealmMapSnapshot,
  meta: ApplySnapshotMeta
): Promise<ApplySnapshotResult> {
  const inDraft = await isDraftRealm(db, realmId).catch(() => false);
  const refits =
    !inDraft && typeof db.subdivision?.findMany === "function"
      ? await planRegionRefits(db, realmId, target, meta.kind)
      : null;
  const regionRefs = (refits?.changes ?? []).map((c): RowRef => ({ table: "Subdivision", id: c.id }));
  const txOutcome = await db.$transaction(
    async (tx) => {
      if (typeof tx.$executeRaw === "function") {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`map-snapshot:${realmId}`}))`;
      }
      // Read live state INSIDE the advisory lock (falling back to db for unit mocks whose tx stubs count only).
      const readClient =
        typeof tx.mapLayer?.findMany === "function" && typeof tx.mapLabel?.findMany === "function"
          ? tx
          : db;
      const plan = await buildApplyPlan(readClient, realmId, target, meta.kind);
      if (meta.liveReadAt) {
        await assertLiveMapUnchanged(
          tx,
          realmId,
          meta.liveReadAt,
          plan.readCounts,
          meta.expectedLiveCounts
        );
      }

      if (plan.totalOps === 0) {
        if (meta.onBeforeCommit) await meta.onBeforeCommit(tx, null);
        return {
          changeId: null,
          touchedCount: 0,
          touchedCountries: plan.touchedCountries,
          validCountryIds: null as Set<string> | null,
          terrainLayersChanged: false,
        };
      }

      const referencedCountries = new Set<string>();
      for (const l of plan.layersToCreate) if (l.countryId) referencedCountries.add(l.countryId);
      for (const l of plan.layersToUpdate) if (l.data.countryId) referencedCountries.add(l.data.countryId);
      const validCountryIds = await resolveExistingCountryIds(tx, realmId, referencedCountries);

      const sanitizeCountry = (cid: string | null) =>
        cid && (!validCountryIds || validCountryIds.has(cid)) ? cid : null;

      const before = {
        ...(await snapshotMapRowsBatched(tx, plan.existingTouches)),
        ...(refits && (await readRefitRegions(tx, refits, regionRefs, plan.politicalOutlineChanges))),
      };
      const createdRefs: RowRef[] = [];

      if (plan.layersToDelete.length > 0) {
        if (typeof tx.mapLayer.deleteMany === "function") {
          for (const batch of chunkArray(plan.layersToDelete.map((d) => d.id), SNAPSHOT_CHUNK_SIZE)) {
            await tx.mapLayer.deleteMany({ where: { id: { in: batch }, realmId } });
          }
        } else {
          for (const del of plan.layersToDelete) await tx.mapLayer.delete({ where: { id: del.id } });
        }
      }

      for (const batch of chunkArray(plan.layersToUpdate, SNAPSHOT_WRITE_BATCH)) {
        await Promise.all(
          batch.map((upd) =>
            tx.mapLayer.update({
              where: { id: upd.id },
              data: {
                geometry: upd.data.geometry as Prisma.InputJsonValue,
                properties: upd.data.properties as Prisma.InputJsonValue,
                countryId: sanitizeCountry(upd.data.countryId),
                displayName: upd.data.displayName,
                areaSqKm: upd.data.areaSqKm,
                centroid: nullableJson(upd.data.centroid),
                boundingBox: nullableJson(upd.data.boundingBox),
                neighbors: nullableJson(upd.data.neighbors),
                isActive: upd.data.isActive,
              },
            })
          )
        );
      }

      createdRefs.push(...(await createLayersBatched(tx, realmId, plan.layersToCreate, validCountryIds)));

      if (plan.labelsToDelete.length > 0) {
        if (typeof tx.mapLabel.deleteMany === "function") {
          for (const batch of chunkArray(plan.labelsToDelete, SNAPSHOT_CHUNK_SIZE)) {
            await tx.mapLabel.deleteMany({ where: { id: { in: batch }, realmId } });
          }
        } else {
          for (const id of plan.labelsToDelete) await tx.mapLabel.delete({ where: { id } });
        }
      }

      for (const batch of chunkArray(plan.labelsToUpdate, SNAPSHOT_WRITE_BATCH)) {
        await Promise.all(
          batch.map((upd) =>
            tx.mapLabel.update({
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
            })
          )
        );
      }

      const candidateLabelIds = plan.labelsToCreate
        .map((lb) => lb.sourceId)
        .filter((id) => typeof id === "string" && id.length > 0);
      const occupiedLabelIds = new Set<string>();
      if (candidateLabelIds.length > 0 && typeof tx.mapLabel.findMany === "function") {
        for (const batch of chunkArray(candidateLabelIds, SNAPSHOT_CHUNK_SIZE)) {
          const rows = await tx.mapLabel.findMany({
            where: { id: { in: batch } },
            select: { id: true },
          });
          for (const r of rows) occupiedLabelIds.add(r.id);
        }
      }
      for (const batch of chunkArray(plan.labelsToCreate, SNAPSHOT_WRITE_BATCH)) {
        const ids = await Promise.all(
          batch.map(async (lb) => {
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
            return created.id;
          })
        );
        for (const id of ids) createdRefs.push({ table: "MapLabel", id });
      }

      createdRefs.push(...(await applyWaterRoutesInTx(tx, realmId, meta.userId, plan.waterPlan)));

      if (refits) await writeRegionChanges(tx, refits.changes, calculateArea);

      const mapRefs = [...plan.existingTouches, ...createdRefs];
      const allRefs = [...mapRefs, ...regionRefs];
      for (const c of createdRefs) before[`${c.table}:${c.id}`] = null;
      const after = {
        ...(await snapshotMapRowsBatched(tx, mapRefs)),
        ...(await snapshotRows(tx, regionRefs)),
      };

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
      if (meta.onBeforeCommit) {
        await meta.onBeforeCommit(tx, log.id);
      }
      return {
        changeId: log.id,
        touchedCount: plan.totalOps,
        touchedCountries: plan.touchedCountries,
        validCountryIds,
        terrainLayersChanged: plan.terrainLayersChanged,
      };
    },
    LONG_TX
  );

  if (txOutcome.touchedCount === 0) {
    return { changeId: null, touchedCount: 0, countryIds: [] };
  }

  const countryIds = [...txOutcome.touchedCountries].filter(
    (cid) => !txOutcome.validCountryIds || txOutcome.validCountryIds.has(cid)
  );
  await runInChunks(countryIds, 5, async (cid) => {
    await syncCountryGeometryFromMapLayer(db, cid).catch((err) => {
      console.error(`[map-snapshot] syncCountryGeometryFromMapLayer failed for ${cid}:`, err);
    });
    if (!inDraft && typeof db.country?.findUnique === "function") {
      await syncMeasuredFactsToCountry(db, cid).catch((err) => {
        console.error(`[map-snapshot] syncMeasuredFactsToCountry failed for ${cid}:`, err);
      });
    }
  });
  await invalidateRealmMap(db, realmId);
  if (!inDraft) {
    broadcastMapUpdate("bulk", undefined, realmId);
    if (txOutcome.terrainLayersChanged && typeof db.mapImportJob?.findFirst === "function") {
      await queueTerrainRebuild(db, realmId, meta.userId).catch((err) => {
        console.error(`[map-snapshot] queueTerrainRebuild failed for ${realmId}:`, err);
      });
    }
  }

  return { changeId: txOutcome.changeId, touchedCount: txOutcome.touchedCount, countryIds };
}
