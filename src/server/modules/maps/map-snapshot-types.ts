/**
 * Shared types and pure helpers for realm map snapshots (Batch 2 + Plan 473).
 */
import { Prisma } from "@prisma/client";

const { DbNull } = Prisma;

export const SNAPSHOT_CHUNK_SIZE = 500;
export const SNAPSHOT_WRITE_BATCH = 25;
export const MAX_SNAPSHOT_LAYERS = 50_000;
export const MAX_SNAPSHOT_LABELS = 10_000;
export const MAX_SNAPSHOT_WATER_ROUTES = 10_000;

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

export interface SnapshotRiverRow {
  /** Logical id across base/live/draft (`dref:<draftRealmId>:<sourceId>` inside drafts). */
  sourceId: string;
  name: string;
  geometry: Prisma.JsonValue;
  lengthKm: number | null;
  wikiPageTitle: string | null;
  wikiSource: string | null;
  editableByOwner: boolean;
}

export interface SnapshotLakeRow {
  /** Logical id across base/live/draft (`dref:<draftRealmId>:<sourceId>` inside drafts). */
  sourceId: string;
  name: string;
  geometry: Prisma.JsonValue;
  areaSqKm: number | null;
  maxDepthM: number | null;
  wikiPageTitle: string | null;
  wikiSource: string | null;
  editableByOwner: boolean;
}

export interface SnapshotRouteRow {
  /** Logical id across base/live/draft (`dref:<draftRealmId>:<sourceId>` inside drafts). */
  sourceId: string;
  routeType: string;
  name: string | null;
  geometry: Prisma.JsonValue;
  stops: Prisma.JsonValue | null;
  properties: Prisma.JsonValue | null;
  isInternational: boolean;
  status: string;
  builtYear: number | null;
  capacity: number | null;
  costBillion: number | null;
  terrainDifficulty: number | null;
  lengthKm: number | null;
  speedKmh: number | null;
}

export interface RealmMapSnapshot {
  version: 1;
  capturedAt: string;
  layers: SnapshotLayerRow[];
  labels: SnapshotLabelRow[];
  /** Additive optional realm-owned rivers (`countryId: null`); absent in pre-Plan-473 snapshots. */
  realmRivers?: SnapshotRiverRow[];
  /** Additive optional realm-owned lakes (`countryId: null`); absent in pre-Plan-473 snapshots. */
  realmLakes?: SnapshotLakeRow[];
  /** Additive optional realm-owned routes (`countryId: null`); absent in pre-Plan-473 snapshots. */
  realmRoutes?: SnapshotRouteRow[];
}

export interface SnapshotSummary {
  layerCount: number;
  nationCount: number;
  labelCount: number;
  riverCount: number;
  lakeCount: number;
  routeCount: number;
}

export interface ExpectedLiveCounts {
  activeLayers: number;
  labels: number;
  rivers: number;
  lakes: number;
  routes: number;
}

export interface ApplySnapshotMeta {
  userId: string;
  kind: "draft-published" | "checkpoint-restored";
  summary: string;
  /** When the live map this result was computed from was read (a publish reads it before merging) */
  liveReadAt?: Date;
  /** Live counts captured at `liveReadAt` so concurrent deletions are caught under the advisory lock. */
  expectedLiveCounts?: ExpectedLiveCounts;
  /** Optional hook executed inside the apply transaction right before commit (e.g. mark draft published). */
  onBeforeCommit?: (tx: Prisma.TransactionClient, changeId: string | null) => Promise<void>;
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

const DRAFT_ROW_PREFIX = "dref:";

export const toJsonValue = <T extends Prisma.JsonValue>(value: T): T =>
  JSON.parse(JSON.stringify(value)) as T;

export const nullableJson = (value: Prisma.JsonValue | null | undefined) =>
  value === null || value === undefined ? DbNull : (value as Prisma.InputJsonValue);

export const layerNaturalKey = (row: Pick<SnapshotLayerRow, "layerType" | "featureId">) =>
  `${row.layerType}:${row.featureId}`;

export function chunkArray<T>(items: readonly T[], size = SNAPSHOT_CHUNK_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export function makeDraftRowId(draftRealmId: string, sourceId: string): string {
  return `${DRAFT_ROW_PREFIX}${draftRealmId}:${sourceId}`;
}

export function extractDraftSourceId(id: string, realmId: string): string {
  const prefix = `${DRAFT_ROW_PREFIX}${realmId}:`;
  return id.startsWith(prefix) ? id.slice(prefix.length) : id;
}

/** Extracts the logical label id (preserving sourceLabelId on draft copies, stripping it from user metadata). */
export function labelSourceId(row: { id: string; metadata: Prisma.JsonValue | null }): string {
  if (row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)) {
    const src = (row.metadata as Record<string, Prisma.JsonValue>).sourceLabelId;
    if (typeof src === "string" && src.length > 0) return src;
  }
  return row.id;
}

/** Strips internal `sourceLabelId` tracking key from label metadata before comparing or writing live rows. */
export function cleanLabelMetadata(meta: Prisma.JsonValue | null): Prisma.JsonValue | null {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return meta;
  const copy = { ...(meta as Record<string, Prisma.JsonValue>) };
  delete copy.sourceLabelId;
  return Object.keys(copy).length > 0 ? copy : null;
}

/** Adds `sourceLabelId` into metadata for draft copies so three-way merge tracks edits back to the live label. */
export function draftLabelMetadata(
  meta: Prisma.JsonValue | null,
  sourceId: string
): Prisma.InputJsonValue {
  const base =
    meta && typeof meta === "object" && !Array.isArray(meta)
      ? { ...(meta as Record<string, Prisma.JsonValue>) }
      : {};
  return { ...base, sourceLabelId: sourceId } as Prisma.InputJsonValue;
}

/** Canonical JSON serializer with fast-path for primitive/coordinate arrays (avoids per-float recursion). */
export function stableJson(value: Prisma.JsonValue | null | undefined): string {
  if (Array.isArray(value)) {
    let allPrimitive = true;
    for (let i = 0; i < value.length; i++) {
      const item = value[i];
      if (item !== null && typeof item === "object") {
        allPrimitive = false;
        break;
      }
    }
    if (allPrimitive) return JSON.stringify(value);
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson((value as Prisma.JsonObject)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export function summarizeSnapshot(snapshot: RealmMapSnapshot): SnapshotSummary {
  return {
    layerCount: snapshot.layers.length,
    nationCount: snapshot.layers.filter((l) => l.layerType === "political").length,
    labelCount: snapshot.labels.length,
    riverCount: snapshot.realmRivers?.length ?? 0,
    lakeCount: snapshot.realmLakes?.length ?? 0,
    routeCount: snapshot.realmRoutes?.length ?? 0,
  };
}

/** Validates and parses a stored JSON snapshot (from `MapCheckpoint.snapshot` or `MapDraft.baseSnapshot`). */
export function parseRealmSnapshot(raw: Prisma.JsonValue): RealmMapSnapshot {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      version: 1,
      capturedAt: new Date(0).toISOString(),
      layers: [],
      labels: [],
    };
  }
  const obj = raw as Record<string, Prisma.JsonValue>;
  return {
    version: 1,
    capturedAt: typeof obj.capturedAt === "string" ? obj.capturedAt : new Date(0).toISOString(),
    layers: Array.isArray(obj.layers) ? (obj.layers as unknown as SnapshotLayerRow[]) : [],
    labels: Array.isArray(obj.labels) ? (obj.labels as unknown as SnapshotLabelRow[]) : [],
    ...(Array.isArray(obj.realmRivers)
      ? { realmRivers: obj.realmRivers as unknown as SnapshotRiverRow[] }
      : {}),
    ...(Array.isArray(obj.realmLakes)
      ? { realmLakes: obj.realmLakes as unknown as SnapshotLakeRow[] }
      : {}),
    ...(Array.isArray(obj.realmRoutes)
      ? { realmRoutes: obj.realmRoutes as unknown as SnapshotRouteRow[] }
      : {}),
  };
}
