/**
 * The realm map's change log: every saved editor edit with before/after snapshots of the rows it touched.
 * History lists it; Revert restores the before snapshots in one transaction, but only while nothing the entry touched
 * has been edited since (owner ruling 2026-12-01: block and explain, never silently undo someone else's work).
 */
import { Prisma, type PrismaClient } from "@prisma/client";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo";
import { bbox as turfBBox } from "@turf/bbox";
import { currentMapChangeGroup } from "./map-change-group";
import { combineUnit, isUndoKind, undoTargets } from "./map-change-undo";

const { DbNull } = Prisma;
import { DEFAULT_REALM_ID } from "~/lib/realms/realm-ids";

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
      return before ? db.mapLayer.upsert(up<Prisma.MapLayerUncheckedCreateInput>(before)) : db.mapLayer.deleteMany(where);
    case "Subdivision":
      return before
        ? db.subdivision.upsert(up<Prisma.SubdivisionUncheckedCreateInput>(before))
        : db.subdivision.deleteMany(where);
    case "City":
      return before ? db.city.upsert(up<Prisma.CityUncheckedCreateInput>(before)) : db.city.deleteMany(where);
    case "PointOfInterest":
      return before
        ? db.pointOfInterest.upsert(up<Prisma.PointOfInterestUncheckedCreateInput>(before))
        : db.pointOfInterest.deleteMany(where);
    case "Peak":
      return before ? db.peak.upsert(up<Prisma.PeakUncheckedCreateInput>(before)) : db.peak.deleteMany(where);
    case "NamedRiver":
      return before
        ? db.namedRiver.upsert(up<Prisma.NamedRiverUncheckedCreateInput>(before))
        : db.namedRiver.deleteMany(where);
    case "NamedLake":
      return before
        ? db.namedLake.upsert(up<Prisma.NamedLakeUncheckedCreateInput>(before))
        : db.namedLake.deleteMany(where);
    case "MapLabel":
      return before ? db.mapLabel.upsert(up<Prisma.MapLabelUncheckedCreateInput>(before)) : db.mapLabel.deleteMany(where);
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

export async function snapshotRows(db: Db, rows: readonly RowRef[]): Promise<Snapshot> {
  const entries = await Promise.all(rows.map(async (r) => [key(r), await readRow(db, r)] as const));
  return Object.fromEntries(entries);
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
      .filter((e) => e.id !== entry.id && !e.revertedAt && !isUndoKind(e.kind ?? "") && e.createdAt > entry.createdAt)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .find((e) => e.features.some((f) => mine.has(key(f)))) ?? null
  );
}

/** Why the viewer may not revert this entry, or null: realm map editors revert anyone's, players only their own. */
export function revertBlocker(
  entry: ChangeEntry,
  viewer: { userId: string; isRealmEditor: boolean }
): "forbidden" | "already-reverted" | null {
  if (entry.revertedAt) return "already-reverted";
  return viewer.isRealmEditor || viewer.userId === entry.userId ? null : "forbidden";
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
        f && typeof f === "object" && !Array.isArray(f) && typeof f.id === "string" && TABLES.has(String(f.table))
          ? [{ table: f.table as LoggedTable, id: f.id }]
          : []
      )
    : [];
const asSnapshot = (value: Prisma.JsonValue | null): Snapshot =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Snapshot) : {};

export type RevertResult =
  | { ok: true; bbox: [number, number, number, number] | null }
  | { ok: false; reason: "edited-since"; entryId: string; byUserId: string }
  | { ok: false; reason: "forbidden" | "already-reverted" | "not-found" | "changed-outside" };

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
  return Object.keys(after).filter((k) => k in current && content(current[k]) !== content(after[k]));
}

/** The nations whose shape rows a snapshot holds, so their Country records can be re-synced after a restore. */
const nationsOf = (...snapshots: Snapshot[]) =>
  new Set(
    snapshots.flatMap((snap) =>
      Object.entries(snap).flatMap(([k, row]) =>
        k.startsWith("MapLayer:") && typeof row?.countryId === "string" ? [row.countryId] : []
      )
    )
  );

/** Where a set of snapshots lies on the map (shapes and points), so the editor can fly to an undone change. */
function snapshotBBox(...snapshots: Snapshot[]): [number, number, number, number] | null {
  const geometries = snapshots.flatMap((snap) =>
    Object.values(snap).flatMap((row) => {
      const geometry = row?.geometry as { type?: string } | null | undefined;
      if (geometry?.type) return [{ type: "Feature" as const, properties: {}, geometry: geometry as GeoJSON.Geometry }];
      const coords = row?.coordinates;
      return Array.isArray(coords) && coords.length === 2
        ? [{ type: "Feature" as const, properties: {}, geometry: { type: "Point" as const, coordinates: coords as number[] } }]
        : [];
    })
  );
  if (geometries.length === 0) return null;
  return turfBBox({ type: "FeatureCollection", features: geometries }) as [number, number, number, number];
}

type LogRecord = NonNullable<Awaited<ReturnType<PrismaClient["mapChangeLog"]["findFirst"]>>>;

/** The rows one step consists of: the entry, or every live entry of its group. */
async function unitOf(db: PrismaClient, row: LogRecord, realmId: string): Promise<LogRecord[]> {
  if (!row.groupId) return [row];
  return db.mapChangeLog.findMany({ where: { realmId, groupId: row.groupId, revertedAt: null } });
}

/** A redo makes what the revert undid live again. */
async function relive(tx: Prisma.TransactionClient, revertOf: string | null) {
  if (!revertOf) return;
  const where = revertOf.startsWith("group:") ? { groupId: revertOf.slice(6) } : { id: revertOf };
  await tx.mapChangeLog.updateMany({ where, data: { revertedAt: null, revertedBy: null } });
}

/**
 * Restores a step (an entry, or its whole group) to how it was before, in one transaction, unless a later edit or a
 * change outside the editor touched the same rows. Reverting a revert is a redo.
 */
export async function revertMapChange(
  db: PrismaClient,
  entryId: string,
  viewer: { userId: string; isRealmEditor: boolean; realmId: string }
): Promise<RevertResult> {
  const row = await db.mapChangeLog.findFirst({ where: { id: entryId, realmId: viewer.realmId } });
  if (!row) return { ok: false, reason: "not-found" };
  const rows = await unitOf(db, row, viewer.realmId);
  for (const r of rows.length > 0 ? rows : [row]) {
    const blocker = revertBlocker({ ...r, features: asRefs(r.features) }, viewer);
    if (blocker) return { ok: false, reason: blocker };
  }
  const unit = combineUnit(
    rows.map((r) => ({ createdAt: r.createdAt, features: asRefs(r.features), before: asSnapshot(r.before), after: asSnapshot(r.after) }))
  );
  const oldest = new Date(Math.min(...rows.map((r) => r.createdAt.getTime())));
  const ids = rows.map((r) => r.id);
  const later = await db.mapChangeLog.findMany({
    where: { realmId: viewer.realmId, createdAt: { gt: oldest }, revertedAt: null, id: { notIn: ids } },
    select: { id: true, userId: true, kind: true, createdAt: true, revertedAt: true, features: true },
  });
  const since = editedSince(
    { id: row.id, userId: row.userId, createdAt: oldest, revertedAt: null, features: unit.features },
    later.map((l) => ({ ...l, features: asRefs(l.features) }))
  );
  if (since) return { ok: false, reason: "edited-since", entryId: since.id, byUserId: since.userId };
  const current = await snapshotRows(db, unit.features);
  if (changedOutside(current, unit.after).length > 0) return { ok: false, reason: "changed-outside" };
  const isRedo = row.kind === "revert";
  await db.$transaction(async (tx) => {
    for (const ref of unit.features) await restoreRow(tx, ref, unit.before[key(ref)] ?? null);
    await tx.mapChangeLog.create({
      data: {
        realmId: viewer.realmId,
        userId: viewer.userId,
        countryId: row.countryId,
        kind: isRedo ? "redo" : "revert",
        summary: isRedo ? row.summary.replace(/^Reverted: /, "Redone: ") : `Reverted: ${row.summary}`,
        revertOf: row.groupId ? `group:${row.groupId}` : row.id,
        features: unit.features.map((f) => ({ table: f.table, id: f.id })),
        before: current,
        after: await snapshotRows(tx, unit.features),
      },
    });
    await tx.mapChangeLog.updateMany({
      where: { id: { in: ids } },
      data: { revertedAt: new Date(), revertedBy: viewer.userId },
    });
    if (isRedo) await relive(tx, row.revertOf);
  });
  for (const countryId of nationsOf(unit.before, current)) {
    await syncCountryGeometryFromMapLayer(db, countryId).catch(() => undefined);
  }
  return { ok: true, bbox: snapshotBBox(unit.before, current) };
}

export interface HistoryFilter {
  realmId: string;
  countryId?: string;
  userId?: string;
  kinds?: string[];
}

/** A realm's log, newest first, without the revert and redo entries (Undone shows on the entry itself). */
export async function listMapChanges(db: PrismaClient, filter: HistoryFilter, page: { cursor?: string; limit: number }) {
  const rows = await db.mapChangeLog.findMany({
    where: {
      realmId: filter.realmId,
      ...(filter.countryId ? { countryId: filter.countryId } : {}),
      ...(filter.userId ? { userId: filter.userId } : {}),
      kind: filter.kinds?.length ? { in: filter.kinds } : { notIn: ["revert", "redo"] },
    },
    orderBy: { createdAt: "desc" },
    take: page.limit + 1,
    ...(page.cursor ? { cursor: { id: page.cursor }, skip: 1 } : {}),
    select: { id: true, userId: true, countryId: true, kind: true, summary: true, groupId: true, createdAt: true, revertedAt: true },
  });
  const items = rows.slice(0, page.limit);
  return { items, nextCursor: rows.length > page.limit ? items.at(-1)?.id : undefined };
}

/** The viewer's Undo and Redo targets in a realm (ids and summaries), from their newest own entries. */
export async function undoState(db: PrismaClient, realmId: string, userId: string) {
  const own = await db.mapChangeLog.findMany({
    where: { realmId, userId },
    orderBy: { createdAt: "desc" },
    take: 50, // ponytail: redo chains longer than 50 steps fall off; page if anyone hits it
    select: { id: true, userId: true, kind: true, groupId: true, revertOf: true, createdAt: true, revertedAt: true, summary: true },
  });
  const { undo, redo } = undoTargets(own);
  return {
    undo: undo && { id: undo.id, summary: undo.summary },
    // a revert entry's summary is "Reverted: <the edit>"; Redo names the edit
    redo: redo && { id: redo.id, summary: redo.summary.replace(/^Reverted: /, "") },
  };
}

/** The realm and name of the nation a country-keyed edit belongs to, for its log entry. */
export async function nationLogContext(db: Pick<PrismaClient, "country">, countryId: string) {
  const country = await db.country.findUnique({ where: { id: countryId }, select: { realmId: true, name: true } });
  return { realmId: country?.realmId ?? DEFAULT_REALM_ID, name: country?.name ?? "the nation" };
}

export const nationRealmId = async (db: Pick<PrismaClient, "country">, countryId: string) =>
  (await nationLogContext(db, countryId)).realmId;
