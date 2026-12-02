/**
 * Pure snapshot diff and three-way merge logic for realm map drafts and checkpoints (Batch 2).
 *
 * Keys:
 *  - MapLayer: `layer:<layerType>:<featureId>`
 *  - Realm MapLabel: `label:<sourceId>`
 */
import type { Prisma } from "@prisma/client";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { bbox as turfBBox } from "@turf/bbox";
import type { RealmMapSnapshot, SnapshotLabelRow, SnapshotLayerRow } from "./map-snapshot";

export type DiffKind = "nation" | "layer" | "label";
export type DiffStatus = "added" | "removed" | "changed";
export type MergeChoice = "draft" | "live";
export type BBox4 = [number, number, number, number];

export interface MapDiffItem {
  key: string;
  kind: DiffKind;
  featureId: string;
  layerType?: string;
  name: string;
  status: DiffStatus;
  areaDeltaSqKm: number | null;
  bbox: BBox4 | null;
}

export interface MapDiffResult {
  counts: { added: number; removed: number; changed: number };
  items: MapDiffItem[];
  /** Political borders from the comparison (`older`) snapshot, rendered dashed over today's map. */
  overlayGeoJSON: FeatureCollection;
}

export interface MergeCleanChange {
  key: string;
  kind: DiffKind;
  featureId: string;
  layerType?: string;
  name: string;
  status: DiffStatus;
  bbox: BBox4 | null;
}

export interface MergeConflict {
  key: string;
  kind: DiffKind;
  featureId: string;
  layerType?: string;
  name: string;
  liveStatus: DiffStatus;
  draftStatus: DiffStatus;
  liveGeometry: Geometry | null;
  draftGeometry: Geometry | null;
  bbox: BBox4 | null;
}

export interface ThreeWayMergePlan {
  cleanChanges: MergeCleanChange[];
  conflicts: MergeConflict[];
  unchangedCount: number;
  /** GeoJSON of conflicting features (each carries `side: "live" | "draft"` and `conflictKey`) for map review. */
  conflictGeoJSON: FeatureCollection;
}

const layerKey = (row: Pick<SnapshotLayerRow, "layerType" | "featureId">) =>
  `layer:${row.layerType}:${row.featureId}`;
const labelKey = (row: Pick<SnapshotLabelRow, "sourceId">) => `label:${row.sourceId}`;

function stable(value: Prisma.JsonValue | null | undefined): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((value as Prisma.JsonObject)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

const layerFingerprint = (row: SnapshotLayerRow | undefined): string =>
  row ? stable(row as unknown as Prisma.JsonObject) : "null";

const labelFingerprint = (row: SnapshotLabelRow | undefined): string =>
  row ? stable(row as unknown as Prisma.JsonObject) : "null";

function asGeometry(raw: Prisma.JsonValue | null | undefined): Geometry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const g = raw as { type?: unknown };
  return typeof g.type === "string" ? (raw as unknown as Geometry) : null;
}

function pointGeometry(coords: Prisma.JsonValue | null | undefined): Geometry | null {
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return { type: "Point", coordinates: [lng, lat] };
}

function bboxOf(...geoms: Array<Geometry | null>): BBox4 | null {
  const features: Feature[] = geoms
    .filter((g): g is Geometry => g !== null)
    .map((geometry) => ({ type: "Feature", properties: {}, geometry }));
  if (features.length === 0) return null;
  try {
    const b = turfBBox({ type: "FeatureCollection", features });
    return [b[0], b[1], b[2], b[3]];
  } catch {
    return null;
  }
}

function diffStatus(before: unknown, after: unknown): DiffStatus {
  if (!before && after) return "added";
  if (before && !after) return "removed";
  return "changed";
}

function layerKind(layerType: string): DiffKind {
  return layerType === "political" ? "nation" : "layer";
}

function layerName(row: SnapshotLayerRow): string {
  return row.displayName || row.featureId;
}

/**
 * Compares `older` against `newer` (e.g., checkpoint vs live, or live vs draft).
 * Returns the structured list of differences plus a GeoJSON overlay of `older`'s political borders.
 */
export function diffSnapshots(older: RealmMapSnapshot, newer: RealmMapSnapshot): MapDiffResult {
  const oldLayers = new Map(older.layers.map((l) => [layerKey(l), l]));
  const newLayers = new Map(newer.layers.map((l) => [layerKey(l), l]));
  const oldLabels = new Map(older.labels.map((l) => [labelKey(l), l]));
  const newLabels = new Map(newer.labels.map((l) => [labelKey(l), l]));

  const items: MapDiffItem[] = [];
  const counts = { added: 0, removed: 0, changed: 0 };

  const allLayerKeys = new Set([...oldLayers.keys(), ...newLayers.keys()]);
  for (const key of allLayerKeys) {
    const a = oldLayers.get(key);
    const b = newLayers.get(key);
    if (layerFingerprint(a) === layerFingerprint(b)) continue;
    const status = diffStatus(a, b);
    counts[status]++;
    const ref = b ?? a!;
    const areaDeltaSqKm =
      a?.areaSqKm != null && b?.areaSqKm != null ? Math.round((b.areaSqKm - a.areaSqKm) * 10) / 10 : null;
    items.push({
      key,
      kind: layerKind(ref.layerType),
      featureId: ref.featureId,
      layerType: ref.layerType,
      name: layerName(ref),
      status,
      areaDeltaSqKm,
      bbox: bboxOf(asGeometry(a?.geometry), asGeometry(b?.geometry)),
    });
  }

  const allLabelKeys = new Set([...oldLabels.keys(), ...newLabels.keys()]);
  for (const key of allLabelKeys) {
    const a = oldLabels.get(key);
    const b = newLabels.get(key);
    if (labelFingerprint(a) === labelFingerprint(b)) continue;
    const status = diffStatus(a, b);
    counts[status]++;
    const ref = b ?? a!;
    items.push({
      key,
      kind: "label",
      featureId: ref.sourceId,
      name: ref.text,
      status,
      areaDeltaSqKm: null,
      bbox: bboxOf(pointGeometry(a?.coordinates), pointGeometry(b?.coordinates)),
    });
  }

  items.sort((x, y) => {
    const rank = { nation: 0, label: 1, layer: 2 }[x.kind] - { nation: 0, label: 1, layer: 2 }[y.kind];
    return rank !== 0 ? rank : x.name.localeCompare(y.name);
  });

  const overlayFeatures: Feature[] = older.layers
    .filter((l) => l.layerType === "political")
    .flatMap((l): Feature[] => {
      const geometry = asGeometry(l.geometry);
      if (!geometry) return [];
      return [{ type: "Feature", properties: { featureId: l.featureId, name: layerName(l) }, geometry }];
    });

  return {
    counts,
    items,
    overlayGeoJSON: { type: "FeatureCollection", features: overlayFeatures },
  };
}

/**
 * Three-way merge analysis: compares `base` (captured when draft started), `live` (realm now), and `draft`.
 * - Untouched in draft -> keep live.
 * - Changed only in draft -> auto-apply.
 * - Changed in both live and draft to the same state -> converged (no conflict).
 * - Changed differently in live and draft -> conflict for the admin to choose.
 */
export function computeThreeWayMerge(
  base: RealmMapSnapshot,
  live: RealmMapSnapshot,
  draft: RealmMapSnapshot
): ThreeWayMergePlan {
  const baseLayers = new Map(base.layers.map((l) => [layerKey(l), l]));
  const liveLayers = new Map(live.layers.map((l) => [layerKey(l), l]));
  const draftLayers = new Map(draft.layers.map((l) => [layerKey(l), l]));

  const baseLabels = new Map(base.labels.map((l) => [labelKey(l), l]));
  const liveLabels = new Map(live.labels.map((l) => [labelKey(l), l]));
  const draftLabels = new Map(draft.labels.map((l) => [labelKey(l), l]));

  const cleanChanges: MergeCleanChange[] = [];
  const conflicts: MergeConflict[] = [];
  const conflictFeatures: Feature[] = [];
  let unchangedCount = 0;

  const allLayerKeys = new Set([...baseLayers.keys(), ...liveLayers.keys(), ...draftLayers.keys()]);
  for (const key of allLayerKeys) {
    const b = baseLayers.get(key);
    const l = liveLayers.get(key);
    const d = draftLayers.get(key);
    const fb = layerFingerprint(b);
    const fl = layerFingerprint(l);
    const fd = layerFingerprint(d);

    if (fd === fb || fd === fl) {
      unchangedCount++;
      continue;
    }
    const ref = d ?? l ?? b!;
    const gLive = asGeometry(l?.geometry);
    const gDraft = asGeometry(d?.geometry);
    const box = bboxOf(gLive, gDraft, asGeometry(b?.geometry));

    if (fl === fb) {
      cleanChanges.push({
        key,
        kind: layerKind(ref.layerType),
        featureId: ref.featureId,
        layerType: ref.layerType,
        name: layerName(ref),
        status: diffStatus(b, d),
        bbox: box,
      });
    } else {
      conflicts.push({
        key,
        kind: layerKind(ref.layerType),
        featureId: ref.featureId,
        layerType: ref.layerType,
        name: layerName(ref),
        liveStatus: diffStatus(b, l),
        draftStatus: diffStatus(b, d),
        liveGeometry: gLive,
        draftGeometry: gDraft,
        bbox: box,
      });
      if (gLive) {
        conflictFeatures.push({
          type: "Feature",
          properties: { conflictKey: key, side: "live", name: layerName(ref) },
          geometry: gLive,
        });
      }
      if (gDraft) {
        conflictFeatures.push({
          type: "Feature",
          properties: { conflictKey: key, side: "draft", name: layerName(ref) },
          geometry: gDraft,
        });
      }
    }
  }

  const allLabelKeys = new Set([...baseLabels.keys(), ...liveLabels.keys(), ...draftLabels.keys()]);
  for (const key of allLabelKeys) {
    const b = baseLabels.get(key);
    const l = liveLabels.get(key);
    const d = draftLabels.get(key);
    const fb = labelFingerprint(b);
    const fl = labelFingerprint(l);
    const fd = labelFingerprint(d);

    if (fd === fb || fd === fl) {
      unchangedCount++;
      continue;
    }
    const ref = d ?? l ?? b!;
    const gLive = pointGeometry(l?.coordinates);
    const gDraft = pointGeometry(d?.coordinates);
    const box = bboxOf(gLive, gDraft, pointGeometry(b?.coordinates));

    if (fl === fb) {
      cleanChanges.push({
        key,
        kind: "label",
        featureId: ref.sourceId,
        name: ref.text,
        status: diffStatus(b, d),
        bbox: box,
      });
    } else {
      conflicts.push({
        key,
        kind: "label",
        featureId: ref.sourceId,
        name: ref.text,
        liveStatus: diffStatus(b, l),
        draftStatus: diffStatus(b, d),
        liveGeometry: gLive,
        draftGeometry: gDraft,
        bbox: box,
      });
      if (gLive) {
        conflictFeatures.push({
          type: "Feature",
          properties: { conflictKey: key, side: "live", name: ref.text },
          geometry: gLive,
        });
      }
      if (gDraft) {
        conflictFeatures.push({
          type: "Feature",
          properties: { conflictKey: key, side: "draft", name: ref.text },
          geometry: gDraft,
        });
      }
    }
  }

  return {
    cleanChanges,
    conflicts,
    unchangedCount,
    conflictGeoJSON: { type: "FeatureCollection", features: conflictFeatures },
  };
}

/**
 * Produces the merged `RealmMapSnapshot` by applying all clean draft changes and resolving every conflict using
 * `choices` (`"draft"` or `"live"`). Throws if any conflict lacks an explicit choice.
 */
export function resolveThreeWayMerge(
  base: RealmMapSnapshot,
  live: RealmMapSnapshot,
  draft: RealmMapSnapshot,
  choices: Record<string, MergeChoice>
): RealmMapSnapshot {
  const baseLayers = new Map(base.layers.map((l) => [layerKey(l), l]));
  const liveLayers = new Map(live.layers.map((l) => [layerKey(l), l]));
  const draftLayers = new Map(draft.layers.map((l) => [layerKey(l), l]));

  const baseLabels = new Map(base.labels.map((l) => [labelKey(l), l]));
  const liveLabels = new Map(live.labels.map((l) => [labelKey(l), l]));
  const draftLabels = new Map(draft.labels.map((l) => [labelKey(l), l]));

  const unresolved: string[] = [];
  const mergedLayers: SnapshotLayerRow[] = [];
  const mergedLabels: SnapshotLabelRow[] = [];

  for (const key of new Set([...baseLayers.keys(), ...liveLayers.keys(), ...draftLayers.keys()])) {
    const b = baseLayers.get(key);
    const l = liveLayers.get(key);
    const d = draftLayers.get(key);
    const fb = layerFingerprint(b);
    const fl = layerFingerprint(l);
    const fd = layerFingerprint(d);

    let winner: SnapshotLayerRow | undefined;
    if (fd === fb || fd === fl) winner = l;
    else if (fl === fb) winner = d;
    else {
      const choice = choices[key];
      if (!choice) {
        unresolved.push(key);
        continue;
      }
      winner = choice === "draft" ? d : l;
    }
    if (winner) mergedLayers.push(winner);
  }

  for (const key of new Set([...baseLabels.keys(), ...liveLabels.keys(), ...draftLabels.keys()])) {
    const b = baseLabels.get(key);
    const l = liveLabels.get(key);
    const d = draftLabels.get(key);
    const fb = labelFingerprint(b);
    const fl = labelFingerprint(l);
    const fd = labelFingerprint(d);

    let winner: SnapshotLabelRow | undefined;
    if (fd === fb || fd === fl) winner = l;
    else if (fl === fb) winner = d;
    else {
      const choice = choices[key];
      if (!choice) {
        unresolved.push(key);
        continue;
      }
      winner = choice === "draft" ? d : l;
    }
    if (winner) mergedLabels.push(winner);
  }

  if (unresolved.length > 0) {
    throw new Error(`Unresolved merge conflicts: ${unresolved.join(", ")}`);
  }

  return {
    version: 1,
    capturedAt: new Date().toISOString(),
    layers: mergedLayers,
    labels: mergedLabels,
  };
}
