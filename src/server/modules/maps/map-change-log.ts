/**
 * The realm map's change log: every saved editor edit with before/after snapshots of the rows it touched.
 * History lists it; Revert restores the before snapshots in one transaction, but only while nothing the entry touched
 * has been edited since (owner ruling 2026-12-01: block and explain, never silently undo someone else's work).
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { DEFAULT_REALM_ID } from "~/lib/realms/realm-ids";

export type LoggedTable =
  | "MapLayer"
  | "Subdivision"
  | "City"
  | "PointOfInterest"
  | "Peak"
  | "NamedRiver"
  | "NamedLake"
  | "MapLabel";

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
  }
}

/** Puts a row back as it was: deletes it when it did not exist, otherwise writes every stored column back. */
async function restoreRow(db: Db, { table, id }: RowRef, before: Prisma.JsonObject | null) {
  const where = { where: { id } };
  const up = <T>(data: Prisma.JsonObject) => ({ where: { id }, create: data as T, update: data as T });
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
): Promise<{ result: T; changeId: string }> {
  const before = await snapshotRows(db, touches);
  const { result, created = [] } = await write();
  const features = [...touches, ...created];
  for (const c of created) before[key(c)] = null;
  const after = await snapshotRows(db, features);
  const logged = await db.mapChangeLog.create({
    select: { id: true },
    data: {
      ...change,
      countryId: change.countryId ?? null,
      features: features.map((f) => ({ table: f.table, id: f.id })),
      before,
      after,
    },
  });
  return { result, changeId: logged.id };
}

export interface ChangeEntry {
  id: string;
  userId: string;
  createdAt: Date;
  revertedAt: Date | null;
  features: RowRef[];
}

/** The earliest later entry, not itself reverted, that touched a row this entry touched; null when there is none. */
export function editedSince(entry: ChangeEntry, all: readonly ChangeEntry[]): ChangeEntry | null {
  const mine = new Set(entry.features.map(key));
  return (
    all
      .filter((e) => e.id !== entry.id && !e.revertedAt && e.createdAt > entry.createdAt)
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
  | { ok: true }
  | { ok: false; reason: "edited-since"; entryId: string; byUserId: string }
  | { ok: false; reason: "forbidden" | "already-reverted" | "not-found" };

/** Restores an entry's before snapshots in one transaction, unless a later edit touched the same rows. */
export async function revertMapChange(
  db: PrismaClient,
  entryId: string,
  viewer: { userId: string; isRealmEditor: boolean; realmId: string }
): Promise<RevertResult> {
  const row = await db.mapChangeLog.findFirst({ where: { id: entryId, realmId: viewer.realmId } });
  if (!row) return { ok: false, reason: "not-found" };
  const entry: ChangeEntry = { ...row, features: asRefs(row.features) };
  const blocker = revertBlocker(entry, viewer);
  if (blocker) return { ok: false, reason: blocker };
  const later = await db.mapChangeLog.findMany({
    where: { realmId: viewer.realmId, createdAt: { gt: row.createdAt }, revertedAt: null },
    select: { id: true, userId: true, createdAt: true, revertedAt: true, features: true },
  });
  const since = editedSince(entry, later.map((l) => ({ ...l, features: asRefs(l.features) })));
  if (since) return { ok: false, reason: "edited-since", entryId: since.id, byUserId: since.userId };
  const before = asSnapshot(row.before);
  await db.$transaction(async (tx) => {
    for (const ref of entry.features) await restoreRow(tx, ref, before[key(ref)] ?? null);
    await tx.mapChangeLog.update({
      where: { id: row.id },
      data: { revertedAt: new Date(), revertedBy: viewer.userId },
    });
  });
  return { ok: true };
}

/** A realm's log, newest first; players see only their own nation's entries. */
export async function listMapChanges(
  db: PrismaClient,
  where: { realmId: string; countryId?: string },
  page: { cursor?: string; limit: number }
) {
  const rows = await db.mapChangeLog.findMany({
    where: { realmId: where.realmId, ...(where.countryId ? { countryId: where.countryId } : {}) },
    orderBy: { createdAt: "desc" },
    take: page.limit + 1,
    ...(page.cursor ? { cursor: { id: page.cursor }, skip: 1 } : {}),
    select: { id: true, userId: true, countryId: true, kind: true, summary: true, createdAt: true, revertedAt: true },
  });
  const items = rows.slice(0, page.limit);
  return { items, nextCursor: rows.length > page.limit ? items.at(-1)?.id : undefined };
}

/** The realm and name of the nation a country-keyed edit belongs to, for its log entry. */
export async function nationLogContext(db: Pick<PrismaClient, "country">, countryId: string) {
  const country = await db.country.findUnique({ where: { id: countryId }, select: { realmId: true, name: true } });
  return { realmId: country?.realmId ?? DEFAULT_REALM_ID, name: country?.name ?? "the nation" };
}

export const nationRealmId = async (db: Pick<PrismaClient, "country">, countryId: string) =>
  (await nationLogContext(db, countryId)).realmId;
