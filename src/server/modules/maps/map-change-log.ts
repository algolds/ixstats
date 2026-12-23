/**
 * The realm map's change log: every saved editor edit with before/after snapshots of the rows it touched.
 * History lists it; Revert restores the before snapshots in one transaction, but only while nothing the entry touched
 * has been edited since (owner ruling 2026-12-01: block and explain, never silently undo someone else's work).
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { bbox as turfBBox } from "@turf/bbox";
import type { MapOfficerPower } from "~/lib/realms/realm-region";
import { currentMapChangeGroup } from "./map-change-group";
import { combineUnit, isUndoKind, undoTargets } from "./map-change-undo";
import { isDraftRealm } from "./map-draft-guard";
import { queueTerrainRebuild, runInChunks } from "./map-building-shared";
import { syncMeasuredFactsToCountry } from "./measured-facts";

const { DbNull } = Prisma;
import { DEFAULT_REALM_ID } from "~/lib/realms/realm-ids";
import { PHYSICAL_LAYERS } from "~/lib/maps/map-version";

/** Interactive transactions over a realm's map (whole groups, shapes with their regions) outlast Prisma's 5 s default. */
export const LONG_TX = { timeout: 60_000, maxWait: 10_000 } as const;

export type LoggedTable =
  | "MapLayer"
  | "Subdivision"
  | "City"
  | "PointOfInterest"
  | "Peak"
  | "NamedRiver"
  | "NamedLake"
  | "MapLabel"
  | "StoryPin"
  | "TransportRoute";

export interface RowRef {
  table: LoggedTable;
  id: string;
}

type Db = PrismaClient | Prisma.TransactionClient;
type Snapshot = Record<string, Prisma.JsonObject | null>;

const key = (r: RowRef) => `${r.table}:${r.id}`;
const toJson = (row: object | null): Prisma.JsonObject | null =>
  row ? (JSON.parse(JSON.stringify(row)) as Prisma.JsonObject) : null;

async function readRow(db: Db, { table, id }: RowRef): Promise<Prisma.JsonObject | null> {
  const where = { where: { id } };
  switch (table) {
    case "MapLayer":
      return toJson(await db.mapLayer.findUnique(where));
    case "Subdivision":
      return toJson(await db.subdivision.findUnique(where));
    case "City":
      return toJson(await db.city.findUnique(where));
    case "PointOfInterest":
      return toJson(await db.pointOfInterest.findUnique(where));
    case "Peak":
      return toJson(await db.peak.findUnique(where));
    case "NamedRiver":
      return toJson(await db.namedRiver.findUnique(where));
    case "NamedLake":
      return toJson(await db.namedLake.findUnique(where));
    case "MapLabel":
      return toJson(await db.mapLabel.findUnique(where));
    case "StoryPin":
      return toJson(await db.storyPin.findUnique(where));
    case "TransportRoute":
      return toJson(await db.transportRoute.findUnique(where));
  }
}

/** Nullable Json columns per table: an empty one is written back as the database null, which Prisma requires. */
const JSON_COLUMNS: Record<LoggedTable, readonly string[]> = {
  MapLayer: ["centroid", "boundingBox", "neighbors"],
  Subdivision: ["climateProfile", "elevationProfile", "waterAccess"],
  City: ["waterAccess"],
  PointOfInterest: ["images", "metadata"],
  MapLabel: ["metadata"],
  StoryPin: ["photos", "metadata"],
  TransportRoute: ["stops", "properties"],
  Peak: [],
  NamedRiver: [],
  NamedLake: [],
};

type RowData = Record<string, Prisma.JsonValue | typeof Prisma.DbNull | undefined>;

function writable(table: LoggedTable, row: Prisma.JsonObject): RowData {
  const data: RowData = { ...row };
  for (const column of JSON_COLUMNS[table]) if (data[column] === null) data[column] = DbNull;
  return data;
}

/** Puts a row back as it was: deletes it when it did not exist, otherwise writes every stored column back. */
async function restoreRow(db: Db, { table, id }: RowRef, before: Prisma.JsonObject | null) {
  const where = { where: { id } };
  const up = <T>(row: Prisma.JsonObject) => {
    const data = writable(table, row);
    return { where: { id }, create: data as T, update: data as T };
  };
  switch (table) {
    case "MapLayer":
      return before
        ? db.mapLayer.upsert(up<Prisma.MapLayerUncheckedCreateInput>(before))
        : db.mapLayer.deleteMany(where);
    case "Subdivision":
      return before
        ? db.subdivision.upsert(up<Prisma.SubdivisionUncheckedCreateInput>(before))
        : db.subdivision.deleteMany(where);
    case "City":
      return before
        ? db.city.upsert(up<Prisma.CityUncheckedCreateInput>(before))
        : db.city.deleteMany(where);
    case "PointOfInterest":
      return before
        ? db.pointOfInterest.upsert(up<Prisma.PointOfInterestUncheckedCreateInput>(before))
        : db.pointOfInterest.deleteMany(where);
    case "Peak":
      return before
        ? db.peak.upsert(up<Prisma.PeakUncheckedCreateInput>(before))
        : db.peak.deleteMany(where);
    case "NamedRiver":
      return before
        ? db.namedRiver.upsert(up<Prisma.NamedRiverUncheckedCreateInput>(before))
        : db.namedRiver.deleteMany(where);
    case "NamedLake":
      return before
        ? db.namedLake.upsert(up<Prisma.NamedLakeUncheckedCreateInput>(before))
        : db.namedLake.deleteMany(where);
    case "MapLabel":
      return before
        ? db.mapLabel.upsert(up<Prisma.MapLabelUncheckedCreateInput>(before))
        : db.mapLabel.deleteMany(where);
    case "StoryPin":
      return before
        ? db.storyPin.upsert(up<Prisma.StoryPinUncheckedCreateInput>(before))
        : db.storyPin.deleteMany(where);
    case "TransportRoute":
      return before
        ? db.transportRoute.upsert(up<Prisma.TransportRouteUncheckedCreateInput>(before))
        : db.transportRoute.deleteMany(where);
  }
}

/** Dependency rank for restoring rows: parents first on upsert, children first on delete. */
const TABLE_RANK: Record<LoggedTable, number> = {
  MapLayer: 0,
  Subdivision: 1,
  City: 2,
  PointOfInterest: 2,
  Peak: 2,
  NamedRiver: 2,
  NamedLake: 2,
  MapLabel: 2,
  StoryPin: 2,
  TransportRoute: 2,
};

const RESTORE_DELETE_CHUNK = 250;
const RESTORE_UPSERT_CHUNK = 25;

async function deleteTableIds(db: Db, table: LoggedTable, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const run = (del: (args: { where: { id: string | { in: string[] } } }) => Promise<unknown>) =>
    (async () => {
      for (let i = 0; i < ids.length; i += RESTORE_DELETE_CHUNK) {
        const chunk = ids.slice(i, i + RESTORE_DELETE_CHUNK);
        await del({ where: { id: chunk.length === 1 ? chunk[0]! : { in: chunk } } });
      }
    })();
  switch (table) {
    case "MapLayer":
      return run((a) => db.mapLayer.deleteMany(a));
    case "Subdivision":
      return run((a) => db.subdivision.deleteMany(a));
    case "City":
      return run((a) => db.city.deleteMany(a));
    case "PointOfInterest":
      return run((a) => db.pointOfInterest.deleteMany(a));
    case "Peak":
      return run((a) => db.peak.deleteMany(a));
    case "NamedRiver":
      return run((a) => db.namedRiver.deleteMany(a));
    case "NamedLake":
      return run((a) => db.namedLake.deleteMany(a));
    case "MapLabel":
      return run((a) => db.mapLabel.deleteMany(a));
    case "StoryPin":
      return run((a) => db.storyPin.deleteMany(a));
    case "TransportRoute":
      return run((a) => db.transportRoute.deleteMany(a));
  }
}

async function deleteRefsGrouped(db: Db, refs: readonly RowRef[]): Promise<void> {
  if (refs.length === 0) return;
  const byTable = new Map<LoggedTable, string[]>();
  for (const r of refs) {
    const list = byTable.get(r.table);
    if (list) list.push(r.id);
    else byTable.set(r.table, [r.id]);
  }
  await Promise.all(
    [...byTable.entries()].map(([t, ids]) => deleteTableIds(db, t, [...new Set(ids)]))
  );
}

async function upsertRefsChunked(db: Db, refs: readonly RowRef[], before: Snapshot): Promise<void> {
  for (let i = 0; i < refs.length; i += RESTORE_UPSERT_CHUNK) {
    await Promise.all(
      refs
        .slice(i, i + RESTORE_UPSERT_CHUNK)
        .map((ref) => restoreRow(db, ref, before[key(ref)] ?? null))
    );
  }
}

/**
 * Restores a set of rows in strict dependency-rank order while batching deletes per table and bounding
 * upsert concurrency:
 *   1) rank-2 child deletes -> rank-1 Subdivision deletes
 *   2) MapLayer deletes (clears conflicting @@unique([realmId, layerType, featureId]) before MapLayer upserts)
 *   3) MapLayer upserts -> rank-1 Subdivision upserts -> rank-2 child upserts
 */
async function restoreRowsBatched(
  db: Db,
  refs: readonly RowRef[],
  before: Snapshot
): Promise<void> {
  const rank2Deletes: RowRef[] = [];
  const rank1Deletes: RowRef[] = [];
  const mapLayerDeletes: RowRef[] = [];
  const mapLayerUpserts: RowRef[] = [];
  const rank1Upserts: RowRef[] = [];
  const rank2Upserts: RowRef[] = [];

  for (const r of refs) {
    const isDelete = before[key(r)] == null;
    const rank = TABLE_RANK[r.table];
    if (isDelete) {
      if (rank === 0) mapLayerDeletes.push(r);
      else if (rank === 1) rank1Deletes.push(r);
      else rank2Deletes.push(r);
    } else {
      if (rank === 0) mapLayerUpserts.push(r);
      else if (rank === 1) rank1Upserts.push(r);
      else rank2Upserts.push(r);
    }
  }

  await deleteRefsGrouped(db, rank2Deletes);
  await deleteRefsGrouped(db, rank1Deletes);
  await deleteRefsGrouped(db, mapLayerDeletes);
  await upsertRefsChunked(db, mapLayerUpserts, before);
  await upsertRefsChunked(db, rank1Upserts, before);
  await upsertRefsChunked(db, rank2Upserts, before);
}

function batchReader(
  db: Db,
  table: LoggedTable
): ((ids: string[]) => Promise<Array<{ id: string }>>) | null {
  const fetch = <T extends { id: string }>(
    delegate:
      | { findMany?: (args: { where: { id: { in: string[] } }; take: number }) => Promise<T[]> }
      | undefined
  ) =>
    typeof delegate?.findMany === "function"
      ? (ids: string[]) => delegate.findMany!({ where: { id: { in: ids } }, take: ids.length })
      : null;
  switch (table) {
    case "MapLayer":
      return fetch(db.mapLayer);
    case "Subdivision":
      return fetch(db.subdivision);
    case "City":
      return fetch(db.city);
    case "PointOfInterest":
      return fetch(db.pointOfInterest);
    case "Peak":
      return fetch(db.peak);
    case "NamedRiver":
      return fetch(db.namedRiver);
    case "NamedLake":
      return fetch(db.namedLake);
    case "MapLabel":
      return fetch(db.mapLabel);
    case "StoryPin":
      return fetch(db.storyPin);
    case "TransportRoute":
      return fetch(db.transportRoute);
  }
}

export async function snapshotRows(db: Db, rows: readonly RowRef[]): Promise<Snapshot> {
  if (rows.length === 0) return {};
  const byTable = new Map<LoggedTable, string[]>();
  const out: Snapshot = {};
  for (const r of rows) {
    out[key(r)] = null;
    const list = byTable.get(r.table);
    if (list) list.push(r.id);
    else byTable.set(r.table, [r.id]);
  }

  await Promise.all(
    [...byTable.entries()].map(async ([table, ids]) => {
      const uniqueIds = [...new Set(ids)];
      const batch = uniqueIds.length > 1 ? batchReader(db, table) : null;
      if (batch) {
        const SNAPSHOT_READ_CHUNK = 500;
        for (let i = 0; i < uniqueIds.length; i += SNAPSHOT_READ_CHUNK) {
          const fetched = await batch(uniqueIds.slice(i, i + SNAPSHOT_READ_CHUNK));
          for (const row of fetched) {
            out[`${table}:${row.id}`] = toJson(row);
          }
        }
        return;
      }
      await Promise.all(
        uniqueIds.map(async (id) => {
          out[`${table}:${id}`] = await readRow(db, { table, id });
        })
      );
    })
  );
  return out;
}

export interface ChangeInput {
  realmId: string;
  userId: string;
  countryId?: string | null;
  kind: string;
  summary: string;
}

/**
 * Runs an editor write and logs it. `touches` are the rows the write may change, read before it runs; the write
 * returns the rows it created (unknown beforehand), which are logged with no before.
 */
export async function withMapChange<T>(
  db: Db,
  change: ChangeInput,
  touches: readonly RowRef[],
  write: () => Promise<{ result: T; created?: readonly RowRef[] }>
): Promise<{ result: T; changeId: string | null }> {
  const before = await snapshotRows(db, touches);
  const { result, created = [] } = await write();
  const features = [...touches, ...created];
  for (const c of created) before[key(c)] = null;
  const after = await snapshotRows(db, features);
  // The edit is saved by now: a log that fails to write must not report the edit as failed
  try {
    const logged = await db.mapChangeLog.create({
      select: { id: true },
      data: {
        ...change,
        countryId: change.countryId ?? null,
        groupId: currentMapChangeGroup(),
        features: features.map((f) => ({ table: f.table, id: f.id })),
        before,
        after,
      },
    });
    return { result, changeId: logged.id };
  } catch (error) {
    console.error("[map-change-log] could not log an edit", error);
    return { result, changeId: null };
  }
}

export interface ChangeEntry {
  id: string;
  userId: string;
  countryId?: string | null;
  /** "revert" and "redo" entries undo another entry and never block older ones */
  kind?: string;
  createdAt: Date;
  revertedAt: Date | null;
  features: RowRef[];
}

/** The earliest later entry, not itself reverted, that touched a row this entry touched; null when there is none. */
export function editedSince(entry: ChangeEntry, all: readonly ChangeEntry[]): ChangeEntry | null {
  const mine = new Set(entry.features.map(key));
  return (
    all
      .filter(
        (e) =>
          e.id !== entry.id &&
          !e.revertedAt &&
          !isUndoKind(e.kind ?? "") &&
          e.createdAt > entry.createdAt
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .find((e) => e.features.some((f) => mine.has(key(f)))) ?? null
  );
}

/** Why the viewer may not revert this entry, or null: editors with `map_revert` revert anyone's; scoped editors revert their own; players only their own on their nation. */
export function revertBlocker(
  entry: ChangeEntry,
  viewer: {
    userId: string;
    isRealmEditor: boolean;
    canRevertOthers?: boolean;
    ownedCountryId?: string | null;
  }
): "forbidden" | "already-reverted" | "identity" | null {
  if (entry.revertedAt || entry.kind === "redo") return "already-reverted";
  // A rename or flag also changed the Country row, which the log does not hold: changed back in the inspector
  if (entry.kind === "identity") return "identity";
  const canRevertAny = viewer.canRevertOthers ?? viewer.isRealmEditor;
  if (canRevertAny) return null;
  if (viewer.userId !== entry.userId) return "forbidden";
  if (!viewer.isRealmEditor && viewer.ownedCountryId !== undefined) {
    if (!entry.countryId || entry.countryId !== viewer.ownedCountryId) return "forbidden";
  }
  return null;
}

const TABLES: ReadonlySet<string> = new Set<LoggedTable>([
  "MapLayer",
  "Subdivision",
  "City",
  "PointOfInterest",
  "Peak",
  "NamedRiver",
  "NamedLake",
  "MapLabel",
  "StoryPin",
  "TransportRoute",
]);

/** The row references stored on an entry, keeping only well-formed ones. */
const asRefs = (features: Prisma.JsonValue): RowRef[] =>
  Array.isArray(features)
    ? features.flatMap((f) =>
        f &&
        typeof f === "object" &&
        !Array.isArray(f) &&
        typeof f.id === "string" &&
        TABLES.has(String(f.table))
          ? [{ table: f.table as LoggedTable, id: f.id }]
          : []
      )
    : [];
const asSnapshot = (value: Prisma.JsonValue | null): Snapshot =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Snapshot) : {};

export type RevertResult =
  /** `physical`: a terrain, climate or water layer changed, so its tiles need new URLs. */
  | { ok: true; bbox: [number, number, number, number] | null; physical: boolean }
  | { ok: false; reason: "edited-since"; entryId: string; byUserId: string }
  | { ok: false; reason: "missing-power"; power: MapOfficerPower }
  | {
      ok: false;
      reason: "forbidden" | "already-reverted" | "identity" | "not-found" | "changed-outside";
    };

const COASTLINE_LAYER_TYPES = new Set([
  "background",
  "altitudes",
  "climate",
  "rivers",
  "lakes",
  "icecaps",
]);
const COASTLINE_CHANGE_KINDS = new Set(["coastline", "continent-created", "terrain-area"]);

function snapshotHasLayerTypes(
  snapshots: readonly Snapshot[],
  layerTypes: ReadonlySet<string>
): boolean {
  for (const snap of snapshots) {
    for (const [k, row] of Object.entries(snap)) {
      if (!k.startsWith("MapLayer:") || !row) continue;
      if (typeof row.layerType === "string" && layerTypes.has(row.layerType)) return true;
    }
  }
  return false;
}

function revertDeletesPoliticalShape(before: Snapshot, after: Snapshot): boolean {
  for (const [k, afterRow] of Object.entries(after)) {
    if (!k.startsWith("MapLayer:") || !afterRow) continue;
    if (
      afterRow.layerType === "political" &&
      afterRow.isActive !== false &&
      (before[k] == null || before[k]?.isActive === false)
    ) {
      return true;
    }
  }
  return false;
}

const DELETE_SHAPE_CHANGE_KINDS = new Set(["nation-shape-deleted", "split", "merge"]);

/** Granular map power required to revert a step, or null if the viewer is permitted. */
function missingRevertPower(
  kinds: readonly string[],
  unit: { before: Snapshot; after: Snapshot },
  viewer: {
    isFounder?: boolean;
    mapPowers?: Partial<Record<MapOfficerPower, boolean>> | null;
  }
): MapOfficerPower | null {
  if (viewer.isFounder || !viewer.mapPowers) return null;
  if (!viewer.mapPowers.map_restore_checkpoint && kinds.some((k) => k === "checkpoint-restored")) {
    return "map_restore_checkpoint";
  }
  if (
    !viewer.mapPowers.map_coastline &&
    (kinds.some((k) => COASTLINE_CHANGE_KINDS.has(k)) ||
      snapshotHasLayerTypes([unit.before, unit.after], COASTLINE_LAYER_TYPES))
  ) {
    return "map_coastline";
  }
  if (
    !viewer.mapPowers.map_delete_shape &&
    (kinds.some((k) => DELETE_SHAPE_CHANGE_KINDS.has(k)) ||
      revertDeletesPoliticalShape(unit.before, unit.after))
  ) {
    return "map_delete_shape";
  }
  return null;
}

async function resolveTargetKinds(
  db: PrismaClient,
  realmId: string,
  row: LogRecord,
  rows: readonly LogRecord[]
): Promise<string[]> {
  const kinds = rows.map((r) => r.kind);
  if (row.kind !== "revert" || !row.revertOf) return kinds;
  if (typeof db.mapChangeLog.findMany !== "function") return kinds;
  const where = row.revertOf.startsWith("group:")
    ? { realmId, groupId: row.revertOf.slice(6) }
    : { realmId, id: row.revertOf };
  const originals = await db.mapChangeLog.findMany({ where, select: { kind: true } });
  for (const orig of originals) kinds.push(orig.kind);
  return kinds;
}

const TERRAIN_REBUILD_LAYERS = new Set(["background", "altitudes"]);

/** Columns that change on every write and say nothing about the row's content. */
const VOLATILE = new Set(["updatedAt"]);
/** JSON with object keys sorted at every depth: JSONB returns keys in its own order. */
function stable(value: Prisma.JsonValue | undefined): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

const content = (row: Prisma.JsonObject | null | undefined) =>
  row ? stable(Object.fromEntries(Object.entries(row).filter(([k]) => !VOLATILE.has(k)))) : "null";

/** Rows that no longer look as the entry left them: changed by something the log never saw (a pipeline, a rebuild). */
export function changedOutside(current: Snapshot, after: Snapshot): string[] {
  return Object.keys(after).filter(
    (k) => k in current && content(current[k]) !== content(after[k])
  );
}

/** The nations whose rows of `table` a snapshot holds, so their Country records can be re-synced after a restore. */
const nationsOf = (table: LoggedTable, ...snapshots: Snapshot[]) =>
  new Set(
    snapshots.flatMap((snap) =>
      Object.entries(snap).flatMap(([k, row]) =>
        k.startsWith(`${table}:`) && typeof row?.countryId === "string" ? [row.countryId] : []
      )
    )
  );

/** Where a set of snapshots lies on the map (shapes and points), so the editor can fly to an undone change. */
function snapshotBBox(...snapshots: Snapshot[]): [number, number, number, number] | null {
  const geometries = snapshots.flatMap((snap) =>
    Object.values(snap).flatMap((row) => {
      const geometry = row?.geometry as { type?: string } | null | undefined;
      if (geometry?.type)
        return [
          { type: "Feature" as const, properties: {}, geometry: geometry as GeoJSON.Geometry },
        ];
      const coords = row?.coordinates;
      return Array.isArray(coords) && coords.length === 2
        ? [
            {
              type: "Feature" as const,
              properties: {},
              geometry: { type: "Point" as const, coordinates: coords as number[] },
            },
          ]
        : [];
    })
  );
  if (geometries.length === 0) return null;
  return turfBBox({ type: "FeatureCollection", features: geometries }) as [
    number,
    number,
    number,
    number,
  ];
}

type LogRecord = NonNullable<Awaited<ReturnType<PrismaClient["mapChangeLog"]["findFirst"]>>>;

/** The rows one step consists of: the entry, or every live entry of its group. */
async function unitOf(db: PrismaClient, row: LogRecord, realmId: string): Promise<LogRecord[]> {
  if (!row.groupId) return [row];
  return db.mapChangeLog.findMany({ where: { realmId, groupId: row.groupId, revertedAt: null } });
}

/** A redo makes what the revert undid live again (strictly scoped to `realmId`). */
async function relive(tx: Prisma.TransactionClient, realmId: string, revertOf: string | null) {
  if (!revertOf) return;
  const where = revertOf.startsWith("group:")
    ? { realmId, groupId: revertOf.slice(6) }
    : { realmId, id: revertOf };
  await tx.mapChangeLog.updateMany({ where, data: { revertedAt: null, revertedBy: null } });
}

/**
 * Restores a step (an entry, or its whole group) to how it was before, in one transaction, unless a later edit or a
 * change outside the editor touched the same rows. Reverting a revert is a redo.
 */
export async function revertMapChange(
  db: PrismaClient,
  entryId: string,
  viewer: {
    userId: string;
    isRealmEditor: boolean;
    canRevertOthers?: boolean;
    isFounder?: boolean;
    mapPowers?: Partial<Record<MapOfficerPower, boolean>> | null;
    realmId: string;
    ownedCountryId?: string | null;
  }
): Promise<RevertResult> {
  const row = await db.mapChangeLog.findFirst({ where: { id: entryId, realmId: viewer.realmId } });
  if (!row) return { ok: false, reason: "not-found" };
  if (row.kind === "redo") return { ok: false, reason: "already-reverted" };
  if (typeof db.realm?.findUnique === "function") {
    const realm = await db.realm.findUnique({
      where: { id: viewer.realmId },
      select: { status: true },
    });
    if (realm?.status === "archived" || realm?.status === "closed") {
      return { ok: false, reason: "forbidden" };
    }
  }
  const rows = await unitOf(db, row, viewer.realmId);
  if (rows.length === 0) return { ok: false, reason: "already-reverted" };
  for (const r of rows) {
    const blocker = revertBlocker({ ...r, features: asRefs(r.features) }, viewer);
    if (blocker) return { ok: false, reason: blocker };
  }
  const unit = combineUnit(
    rows.map((r) => ({
      createdAt: r.createdAt,
      features: asRefs(r.features),
      before: asSnapshot(r.before),
      after: asSnapshot(r.after),
    }))
  );
  const allKinds = await resolveTargetKinds(db, viewer.realmId, row, rows);
  const missingPower = missingRevertPower(allKinds, unit, viewer);
  if (missingPower) return { ok: false, reason: "missing-power", power: missingPower };
  const oldest = new Date(Math.min(...rows.map((r) => r.createdAt.getTime())));
  const ids = rows.map((r) => r.id);
  const isRedo = row.kind === "revert";

  let outcome: RevertResult = { ok: true, bbox: null, physical: false };
  let restoredCurrent: Snapshot = {};

  await db.$transaction(async (tx) => {
    const logFindMany =
      typeof tx.mapChangeLog?.findMany === "function"
        ? tx.mapChangeLog.findMany.bind(tx.mapChangeLog)
        : db.mapChangeLog.findMany.bind(db.mapChangeLog);
    const later = await logFindMany({
      where: {
        realmId: viewer.realmId,
        createdAt: { gt: oldest },
        revertedAt: null,
        id: { notIn: ids },
      },
      select: {
        id: true,
        userId: true,
        kind: true,
        createdAt: true,
        revertedAt: true,
        features: true,
      },
    });
    const since = editedSince(
      {
        id: row.id,
        userId: row.userId,
        createdAt: oldest,
        revertedAt: null,
        features: unit.features,
      },
      later.map((l) => ({ ...l, features: asRefs(l.features) }))
    );
    if (since) {
      outcome = { ok: false, reason: "edited-since", entryId: since.id, byUserId: since.userId };
      return;
    }

    const current = await snapshotRows(tx, unit.features);
    if (changedOutside(current, unit.after).length > 0) {
      outcome = { ok: false, reason: "changed-outside" };
      return;
    }

    // Atomically claim the entries before mutating rows so concurrent reverts cannot race.
    const claimed = await tx.mapChangeLog.updateMany({
      where: { id: { in: ids }, revertedAt: null },
      data: { revertedAt: new Date(), revertedBy: viewer.userId },
    });
    if (claimed.count !== ids.length) {
      outcome = { ok: false, reason: "already-reverted" };
      return;
    }

    await restoreRowsBatched(tx, unit.features, unit.before);
    await tx.mapChangeLog.create({
      data: {
        realmId: viewer.realmId,
        userId: viewer.userId,
        countryId: row.countryId,
        kind: isRedo ? "redo" : "revert",
        summary: isRedo
          ? row.summary.replace(/^Reverted: /, "Redone: ")
          : `Reverted: ${row.summary}`,
        revertOf: row.groupId ? `group:${row.groupId}` : row.id,
        features: unit.features.map((f) => ({ table: f.table, id: f.id })),
        before: current,
        after: await snapshotRows(tx, unit.features),
      },
    });
    if (isRedo) await relive(tx, viewer.realmId, row.revertOf);
    restoredCurrent = current;
    outcome = {
      ok: true,
      bbox: snapshotBBox(unit.before, current),
      physical: snapshotHasLayerTypes([unit.before, current], PHYSICAL_LAYERS),
    };
  }, LONG_TX);

  if (!outcome.ok) return outcome;
  const inDraft = await isDraftRealm(db, viewer.realmId).catch(() => false);
  if (!inDraft) {
    const reshaped = nationsOf("MapLayer", unit.before, restoredCurrent);
    // Measured facts come from shapes and cities (capital, largest city)
    const measured = [
      ...new Set([...reshaped, ...nationsOf("City", unit.before, restoredCurrent)]),
    ];
    await runInChunks(measured, 5, async (countryId) => {
      if (reshaped.has(countryId)) {
        await syncCountryGeometryFromMapLayer(db, countryId).catch((err) => {
          console.error(
            `[map-change-log] syncCountryGeometryFromMapLayer failed for ${countryId}:`,
            err
          );
        });
      }
      await syncMeasuredFactsToCountry(db, countryId).catch((err) => {
        console.error(`[map-change-log] syncMeasuredFactsToCountry failed for ${countryId}:`, err);
      });
    });
    if (snapshotHasLayerTypes([unit.before, restoredCurrent], TERRAIN_REBUILD_LAYERS)) {
      await queueTerrainRebuild(db, viewer.realmId, viewer.userId).catch(() => undefined);
    }
  }
  return outcome;
}

export interface HistoryFilter {
  realmId: string;
  countryId?: string;
  userId?: string;
  kinds?: string[];
}

/** A realm's log, newest first, collapsing grouped entries into one row, without revert/redo entries. */
export async function listMapChanges(
  db: PrismaClient,
  filter: HistoryFilter,
  page: { cursor?: string; limit: number }
) {
  const where: Prisma.MapChangeLogWhereInput = {
    realmId: filter.realmId,
    ...(filter.countryId ? { countryId: filter.countryId } : {}),
    ...(filter.userId ? { userId: filter.userId } : {}),
    kind: filter.kinds?.length ? { in: filter.kinds } : { notIn: ["revert", "redo"] },
  };
  const take = page.limit * 2 + 1;
  const items: Awaited<ReturnType<typeof historyRows>> = [];
  let cursor = page.cursor;
  // A long group collapses to one row, so read on until the page is full or the log ends
  for (;;) {
    const rows = await historyRows(db, where, take, cursor);
    const newest = await newestOfGroups(db, where, rows);
    for (const r of rows) {
      if (r.groupId && newest.get(r.groupId) !== r.id) continue;
      if (items.length === page.limit) return { items, nextCursor: items.at(-1)?.id };
      items.push(r);
    }
    if (rows.length < take) return { items, nextCursor: undefined };
    cursor = rows.at(-1)!.id;
  }
}

const historyRows = (
  db: PrismaClient,
  where: Prisma.MapChangeLogWhereInput,
  take: number,
  cursor?: string
) =>
  db.mapChangeLog.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      userId: true,
      countryId: true,
      kind: true,
      summary: true,
      groupId: true,
      createdAt: true,
      revertedAt: true,
    },
  });

/** Each group's newest entry the filter lets through: the one row the group shows as, on whichever page it falls. */
async function newestOfGroups(
  db: PrismaClient,
  where: Prisma.MapChangeLogWhereInput,
  rows: readonly { groupId: string | null }[]
): Promise<Map<string | null, string>> {
  const groupIds = [...new Set(rows.flatMap((r) => (r.groupId ? [r.groupId] : [])))];
  if (groupIds.length === 0) return new Map();
  const members = await db.mapChangeLog.findMany({
    where: { ...where, groupId: { in: groupIds } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    distinct: ["groupId"],
    // One row per group, set explicitly: ~/server/db cuts an unbounded read at 1,000 rows
    take: groupIds.length,
    select: { id: true, groupId: true },
  });
  return new Map(members.map((m) => [m.groupId, m.id]));
}

/** The viewer's Undo and Redo targets in a realm (ids and summaries), from their newest own entries. */
export async function undoState(db: PrismaClient, realmId: string, userId: string) {
  const [recent, newestLive] = await Promise.all([
    db.mapChangeLog.findMany({
      where: { realmId, userId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        userId: true,
        kind: true,
        groupId: true,
        revertOf: true,
        createdAt: true,
        revertedAt: true,
        summary: true,
      },
    }),
    db.mapChangeLog.findFirst({
      where: { realmId, userId, revertedAt: null, kind: { notIn: ["revert", "redo", "identity"] } },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        userId: true,
        kind: true,
        groupId: true,
        revertOf: true,
        createdAt: true,
        revertedAt: true,
        summary: true,
      },
    }),
  ]);
  const combined =
    newestLive && !recent.some((r) => r.id === newestLive.id) ? [...recent, newestLive] : recent;
  const { undo, redo } = undoTargets(combined);
  return {
    undo: undo && { id: undo.id, summary: undo.summary },
    // a revert entry's summary is "Reverted: <the edit>"; Redo names the edit
    redo: redo && { id: redo.id, summary: redo.summary.replace(/^Reverted: /, "") },
  };
}

/** The realm and name of the nation a country-keyed edit belongs to, for its log entry. */
export async function nationLogContext(db: Pick<PrismaClient, "country">, countryId: string) {
  const country = await db.country.findUnique({
    where: { id: countryId },
    select: { realmId: true, name: true },
  });
  return { realmId: country?.realmId ?? DEFAULT_REALM_ID, name: country?.name ?? "the nation" };
}

export const nationRealmId = async (db: Pick<PrismaClient, "country">, countryId: string) =>
  (await nationLogContext(db, countryId)).realmId;
