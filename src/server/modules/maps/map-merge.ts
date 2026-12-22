/**
 * Pure snapshot diff and three-way merge logic for realm map drafts and checkpoints (Batch 2 + Plan 473).
 *
 * Keys:
 *  - MapLayer: `layer:<layerType>:<featureId>`
 *  - Realm MapLabel: `label:<sourceId>`
 *  - Realm NamedRiver: `river:<sourceId>`
 *  - Realm NamedLake: `lake:<sourceId>`
 *  - Realm TransportRoute: `route:<sourceId>`
 */
import type { Prisma } from "@prisma/client";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { bbox as turfBBox } from "@turf/bbox";
import type {
  RealmMapSnapshot,
  SnapshotLabelRow,
  SnapshotLakeRow,
  SnapshotLayerRow,
  SnapshotRiverRow,
  SnapshotRouteRow,
} from "./map-snapshot";

export type DiffKind = "nation" | "layer" | "label" | "river" | "lake" | "route";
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
const riverKey = (row: Pick<SnapshotRiverRow, "sourceId">) => `river:${row.sourceId}`;
const lakeKey = (row: Pick<SnapshotLakeRow, "sourceId">) => `lake:${row.sourceId}`;
const routeKey = (row: Pick<SnapshotRouteRow, "sourceId">) => `route:${row.sourceId}`;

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

const fingerprint = <T>(row: T | undefined): string =>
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

interface CollectionAdapter<T> {
  keyOf: (row: T) => string;
  kindOf: (row: T) => DiffKind;
  featureIdOf: (row: T) => string;
  layerTypeOf?: (row: T) => string;
  nameOf: (row: T) => string;
  geomOf: (row: T | undefined) => Geometry | null;
  areaDelta?: (older: T | undefined, newer: T | undefined) => number | null;
}

const LAYER_ADAPTER: CollectionAdapter<SnapshotLayerRow> = {
  keyOf: layerKey,
  kindOf: (r) => (r.layerType === "political" ? "nation" : "layer"),
  featureIdOf: (r) => r.featureId,
  layerTypeOf: (r) => r.layerType,
  nameOf: (r) => r.displayName || r.featureId,
  geomOf: (r) => asGeometry(r?.geometry),
  areaDelta: (a, b) =>
    a?.areaSqKm != null && b?.areaSqKm != null
      ? Math.round((b.areaSqKm - a.areaSqKm) * 10) / 10
      : null,
};

const LABEL_ADAPTER: CollectionAdapter<SnapshotLabelRow> = {
  keyOf: labelKey,
  kindOf: () => "label",
  featureIdOf: (r) => r.sourceId,
  nameOf: (r) => r.text,
  geomOf: (r) => pointGeometry(r?.coordinates),
};

const RIVER_ADAPTER: CollectionAdapter<SnapshotRiverRow> = {
  keyOf: riverKey,
  kindOf: () => "river",
  featureIdOf: (r) => r.sourceId,
  nameOf: (r) => r.name,
  geomOf: (r) => asGeometry(r?.geometry),
};

const LAKE_ADAPTER: CollectionAdapter<SnapshotLakeRow> = {
  keyOf: lakeKey,
  kindOf: () => "lake",
  featureIdOf: (r) => r.sourceId,
  nameOf: (r) => r.name,
  geomOf: (r) => asGeometry(r?.geometry),
  areaDelta: (a, b) =>
    a?.areaSqKm != null && b?.areaSqKm != null
      ? Math.round((b.areaSqKm - a.areaSqKm) * 10) / 10
      : null,
};

const ROUTE_ADAPTER: CollectionAdapter<SnapshotRouteRow> = {
  keyOf: routeKey,
  kindOf: () => "route",
  featureIdOf: (r) => r.sourceId,
  nameOf: (r) => r.name || r.routeType,
  geomOf: (r) => asGeometry(r?.geometry),
};

function diffCollection<T>(
  olderRows: readonly T[],
  newerRows: readonly T[],
  adapter: CollectionAdapter<T>,
  items: MapDiffItem[],
  counts: { added: number; removed: number; changed: number }
) {
  const oldMap = new Map(olderRows.map((r) => [adapter.keyOf(r), r]));
  const newMap = new Map(newerRows.map((r) => [adapter.keyOf(r), r]));
  for (const key of new Set([...oldMap.keys(), ...newMap.keys()])) {
    const a = oldMap.get(key);
    const b = newMap.get(key);
    if (fingerprint(a) === fingerprint(b)) continue;
    const status = diffStatus(a, b);
    counts[status]++;
    const ref = b ?? a!;
    items.push({
      key,
      kind: adapter.kindOf(ref),
      featureId: adapter.featureIdOf(ref),
      ...(adapter.layerTypeOf ? { layerType: adapter.layerTypeOf(ref) } : {}),
      name: adapter.nameOf(ref),
      status,
      areaDeltaSqKm: adapter.areaDelta ? adapter.areaDelta(a, b) : null,
      bbox: bboxOf(adapter.geomOf(a), adapter.geomOf(b)),
    });
  }
}

const KIND_RANK: Record<DiffKind, number> = {
  nation: 0,
  label: 1,
  river: 2,
  lake: 3,
  route: 4,
  layer: 5,
};

/**
 * Compares `older` against `newer` (e.g., checkpoint vs live, or live vs draft).
 * Returns the structured list of differences plus a GeoJSON overlay of `older`'s political borders.
 */
export function diffSnapshots(older: RealmMapSnapshot, newer: RealmMapSnapshot): MapDiffResult {
  const items: MapDiffItem[] = [];
  const counts = { added: 0, removed: 0, changed: 0 };

  diffCollection(older.layers, newer.layers, LAYER_ADAPTER, items, counts);
  diffCollection(older.labels, newer.labels, LABEL_ADAPTER, items, counts);
  diffCollection(older.realmRivers ?? [], newer.realmRivers ?? [], RIVER_ADAPTER, items, counts);
  diffCollection(older.realmLakes ?? [], newer.realmLakes ?? [], LAKE_ADAPTER, items, counts);
  diffCollection(older.realmRoutes ?? [], newer.realmRoutes ?? [], ROUTE_ADAPTER, items, counts);

  items.sort((x, y) => {
    const rank = KIND_RANK[x.kind] - KIND_RANK[y.kind];
    return rank !== 0 ? rank : x.name.localeCompare(y.name);
  });

  const overlayFeatures: Feature[] = older.layers
    .filter((l) => l.layerType === "political")
    .flatMap((l): Feature[] => {
      const geometry = asGeometry(l.geometry);
      if (!geometry) return [];
      return [
        {
          type: "Feature",
          properties: { featureId: l.featureId, name: l.displayName || l.featureId },
          geometry,
        },
      ];
    });

  return {
    counts,
    items,
    overlayGeoJSON: { type: "FeatureCollection", features: overlayFeatures },
  };
}

function mergeAnalyzeCollection<T>(
  baseRows: readonly T[],
  liveRows: readonly T[],
  draftRows: readonly T[],
  adapter: CollectionAdapter<T>,
  acc: {
    cleanChanges: MergeCleanChange[];
    conflicts: MergeConflict[];
    conflictFeatures: Feature[];
    unchangedCount: number;
  }
) {
  const baseMap = new Map(baseRows.map((r) => [adapter.keyOf(r), r]));
  const liveMap = new Map(liveRows.map((r) => [adapter.keyOf(r), r]));
  const draftMap = new Map(draftRows.map((r) => [adapter.keyOf(r), r]));

  for (const key of new Set([...baseMap.keys(), ...liveMap.keys(), ...draftMap.keys()])) {
    const b = baseMap.get(key);
    const l = liveMap.get(key);
    const d = draftMap.get(key);
    const fb = fingerprint(b);
    const fl = fingerprint(l);
    const fd = fingerprint(d);

    if (fd === fb || fd === fl) {
      acc.unchangedCount++;
      continue;
    }
    const ref = d ?? l ?? b!;
    const gLive = adapter.geomOf(l);
    const gDraft = adapter.geomOf(d);
    const box = bboxOf(gLive, gDraft, adapter.geomOf(b));
    const layerTypeProp = adapter.layerTypeOf ? { layerType: adapter.layerTypeOf(ref) } : {};

    if (fl === fb) {
      acc.cleanChanges.push({
        key,
        kind: adapter.kindOf(ref),
        featureId: adapter.featureIdOf(ref),
        ...layerTypeProp,
        name: adapter.nameOf(ref),
        status: diffStatus(b, d),
        bbox: box,
      });
    } else {
      acc.conflicts.push({
        key,
        kind: adapter.kindOf(ref),
        featureId: adapter.featureIdOf(ref),
        ...layerTypeProp,
        name: adapter.nameOf(ref),
        liveStatus: diffStatus(b, l),
        draftStatus: diffStatus(b, d),
        bbox: box,
      });
      if (gLive) {
        acc.conflictFeatures.push({
          type: "Feature",
          properties: { conflictKey: key, side: "live", name: adapter.nameOf(ref) },
          geometry: gLive,
        });
      }
      if (gDraft) {
        acc.conflictFeatures.push({
          type: "Feature",
          properties: { conflictKey: key, side: "draft", name: adapter.nameOf(ref) },
          geometry: gDraft,
        });
      }
    }
  }
}

/**
 * Three-way merge analysis: compares `base` (captured when draft started), `live` (realm now), and `draft`.
 */
export function computeThreeWayMerge(
  base: RealmMapSnapshot,
  live: RealmMapSnapshot,
  draft: RealmMapSnapshot
): ThreeWayMergePlan {
  const acc = {
    cleanChanges: [] as MergeCleanChange[],
    conflicts: [] as MergeConflict[],
    conflictFeatures: [] as Feature[],
    unchangedCount: 0,
  };

  mergeAnalyzeCollection(base.layers, live.layers, draft.layers, LAYER_ADAPTER, acc);
  mergeAnalyzeCollection(base.labels, live.labels, draft.labels, LABEL_ADAPTER, acc);
  mergeAnalyzeCollection(
    base.realmRivers ?? [],
    live.realmRivers ?? [],
    draft.realmRivers ?? [],
    RIVER_ADAPTER,
    acc
  );
  mergeAnalyzeCollection(
    base.realmLakes ?? [],
    live.realmLakes ?? [],
    draft.realmLakes ?? [],
    LAKE_ADAPTER,
    acc
  );
  mergeAnalyzeCollection(
    base.realmRoutes ?? [],
    live.realmRoutes ?? [],
    draft.realmRoutes ?? [],
    ROUTE_ADAPTER,
    acc
  );

  return {
    cleanChanges: acc.cleanChanges,
    conflicts: acc.conflicts,
    unchangedCount: acc.unchangedCount,
    conflictGeoJSON: { type: "FeatureCollection", features: acc.conflictFeatures },
  };
}

function mergeResolveCollection<T>(
  baseRows: readonly T[],
  liveRows: readonly T[],
  draftRows: readonly T[],
  keyOf: (row: T) => string,
  choices: Record<string, MergeChoice>,
  unresolved: string[]
): T[] {
  const baseMap = new Map(baseRows.map((r) => [keyOf(r), r]));
  const liveMap = new Map(liveRows.map((r) => [keyOf(r), r]));
  const draftMap = new Map(draftRows.map((r) => [keyOf(r), r]));
  const merged: T[] = [];

  for (const key of new Set([...baseMap.keys(), ...liveMap.keys(), ...draftMap.keys()])) {
    const b = baseMap.get(key);
    const l = liveMap.get(key);
    const d = draftMap.get(key);
    const fb = fingerprint(b);
    const fl = fingerprint(l);
    const fd = fingerprint(d);

    let winner: T | undefined;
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
    if (winner) merged.push(winner);
  }
  return merged;
}

/**
 * `target` with every nation link the live map gained since `base` kept: a shape linked since keeps its live nation,
 * and a nation linked elsewhere since is not also given back another shape. Links unchanged since `base` follow `target`.
 */
export function keepNewerNationLinks(
  target: readonly SnapshotLayerRow[],
  live: readonly SnapshotLayerRow[],
  base: readonly SnapshotLayerRow[]
): SnapshotLayerRow[] {
  const targetKeys = new Set(target.map(layerKey));
  const baseLinks = new Map(base.map((r) => [layerKey(r), r.countryId]));
  const newer = new Map(
    live
      .filter((r) => r.layerType === "political" && r.countryId && targetKeys.has(layerKey(r)))
      .filter((r) => baseLinks.get(layerKey(r)) !== r.countryId)
      .map((r) => [layerKey(r), r.countryId])
  );
  const linkedSince = new Set(newer.values());
  const liveLinks = new Map(live.map((r) => [layerKey(r), r.countryId]));
  return target.map((row) => {
    if (row.layerType !== "political") return row;
    const link = newer.get(layerKey(row));
    if (link) return { ...row, countryId: link };
    const movedAway = linkedSince.has(row.countryId) && liveLinks.get(layerKey(row)) !== row.countryId;
    return movedAway ? { ...row, countryId: null } : row;
  });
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
  const unresolved: string[] = [];
  const mergedLayers = mergeResolveCollection(
    base.layers,
    live.layers,
    draft.layers,
    layerKey,
    choices,
    unresolved
  );
  const mergedLabels = mergeResolveCollection(
    base.labels,
    live.labels,
    draft.labels,
    labelKey,
    choices,
    unresolved
  );
  const mergedRivers = mergeResolveCollection(
    base.realmRivers ?? [],
    live.realmRivers ?? [],
    draft.realmRivers ?? [],
    riverKey,
    choices,
    unresolved
  );
  const mergedLakes = mergeResolveCollection(
    base.realmLakes ?? [],
    live.realmLakes ?? [],
    draft.realmLakes ?? [],
    lakeKey,
    choices,
    unresolved
  );
  const mergedRoutes = mergeResolveCollection(
    base.realmRoutes ?? [],
    live.realmRoutes ?? [],
    draft.realmRoutes ?? [],
    routeKey,
    choices,
    unresolved
  );

  if (unresolved.length > 0) {
    throw new Error(`Unresolved merge conflicts: ${unresolved.join(", ")}`);
  }

  return {
    version: 1,
    capturedAt: new Date().toISOString(),
    layers: keepNewerNationLinks(mergedLayers, live.layers, base.layers),
    labels: mergedLabels,
    realmRivers: mergedRivers,
    realmLakes: mergedLakes,
    realmRoutes: mergedRoutes,
  };
}
