import type { PrismaClient } from "@prisma/client";
import { invalidateCache } from "~/lib/cache";
import { broadcastMapUpdate } from "~/lib/maps/map-update-bus";
import { isRealmPublished } from "~/server/modules/realms/realms.access";
import { clearLayerCache, clearRealmLayerCache } from "./layer-cache";

// One place that says "this realm's map changed". Every write path that changes what a realm's map layers hold
// (borders, imports, rollbacks, linkage, sovereignty, area recomputes) calls invalidateRealmMap after the write
// commits. It clears the server's assembled-layer caches and the cached map reads and moves
// Realm.mapVersion (one up, but never below the epoch second, so a restored database never serves a number it served
// before), which versioned layer and tile URLs carry: a new version is a new URL, so browsers and CDNs
// never serve the old map. It then announces the new version on the live-sync stream, naming the realm, so open maps
// of that realm (and no other) fetch it. This is a cross-domain primitive (src/server/shared), like layer-cache.ts.

type VersionWriter = Pick<PrismaClient, "$queryRaw">;
type AllVersionsWriter = Pick<PrismaClient, "$executeRaw">;
type VersionReader = { realm: Pick<PrismaClient["realm"], "findUnique"> };

/**
 * Cached tRPC reads of map data, matched by procedure path. Their keys carry the realm only for non-Ixnay
 * realms, so a bump drops them for every realm; a refill is cheap. (The layers themselves are not tRPC: the
 * versioned layer route serves them, keyed by the map version.)
 */
export const MAP_TRPC_KEYS: string[] = [
  "geoCore.getWorldMapAsOf",
  "geoCore.getMapBundleMarkers",
  "geoCore.getMapBundleDetail",
  "geoCore.getCountryFeatures",
  "geoCore.getAllMapFeatures",
  "geoCore.getCountryGeometry",
  "geoCore.getCountryGeoProfile",
  "geoCore.getCountryLinkage",
  "geoCore.getNeighbors",
  "geoCore.listCountries",
  "countryGeo.getCountryGeoBundle",
  "geoEditor.validateLinkage",
];

/**
 * The Country columns the political layer reads: `continent` and `region` (tags on each of its features) and `name`
 * (a sovereign's name on its subjects' features). A country save bumps the map version only when one changed.
 */
export const COUNTRY_MAP_SELECT = {
  realmId: true,
  name: true,
  continent: true,
  region: true,
} as const;

type CountryMapFields = { name: string; continent: string | null; region: string | null };

/** True when `updates` names a column the political layer reads (so a before/after comparison is worth a read). */
export function touchesCountryMapFields(updates: object): boolean {
  return "name" in updates || "continent" in updates || "region" in updates;
}

/** True when a country's map-visible columns differ; with no `before` row, assume they do. */
export function countryMapChanged(
  before: CountryMapFields | null,
  after: CountryMapFields
): boolean {
  return (
    !before ||
    before.name !== after.name ||
    before.continent !== after.continent ||
    before.region !== after.region
  );
}

/** Called when a realm's map changed (null: every realm). For caches that live outside layer-cache.ts. */
type MapInvalidationHook = (realmId: string | null) => void;

const hooks = new Set<MapInvalidationHook>();

/** Register cleanup for a cache keyed by realm (the packed-layer LRU, the tile access memo). Returns the unregister. */
export function onMapInvalidated(hook: MapInvalidationHook): () => void {
  hooks.add(hook);
  return () => {
    hooks.delete(hook);
  };
}

function runHooks(realmId: string | null): void {
  for (const hook of hooks) {
    try {
      hook(realmId);
    } catch (error) {
      console.error("[map-invalidation] hook failed:", error);
    }
  }
}

const VERSION_TTL_MS = 5_000;
export type RealmMapVersions = { version: number; physicalVersion: number };
const versionMemo = new Map<string, { versions: RealmMapVersions; at: number }>();
/** Bumped around every invalidation, so a read that an invalidation overtook is not memoised. */
let epoch = 0;

/**
 * The realm's map versions, memoised in this process for 5 s (the tiny `realms.map.version` query is hit by every
 * map load): `version` (Realm.mapVersion) and `physicalVersion` (Realm.physicalVersion, which only changes to the
 * physical map move). An invalidation here drops the memo at once; one made by another process (the cron worker)
 * shows up within the TTL. A realm with no row reads as 0.
 */
export async function getRealmMapVersion(
  db: VersionReader,
  realmId: string
): Promise<RealmMapVersions> {
  const hit = versionMemo.get(realmId);
  if (hit && Date.now() - hit.at < VERSION_TTL_MS) return hit.versions;
  const startedAt = epoch;
  const row = await db.realm.findUnique({
    where: { id: realmId },
    select: { mapVersion: true, physicalVersion: true },
  });
  const versions = { version: row?.mapVersion ?? 0, physicalVersion: row?.physicalVersion ?? 0 };
  if (epoch === startedAt) versionMemo.set(realmId, { versions, at: Date.now() });
  return versions;
}

async function dropMapReads(): Promise<void> {
  await invalidateCache(MAP_TRPC_KEYS).catch(() => undefined);
}

/**
 * A realm's map changed: clear its assembled layers, the cached map reads and the memoised version, and increment
 * Realm.mapVersion (and Realm.physicalVersion unless `physical: false`), then tell live-sync viewers of that realm. Call it AFTER the write commits (not inside its
 * transaction: a reader could rebuild the old data between the clear and the commit). Returns the new version, 0
 * when the realm has no row. Ixnay is realm "default".
 */
export async function invalidateRealmMap(
  db: VersionWriter,
  realmId: string,
  { physical = true }: { physical?: boolean } = {}
): Promise<number> {
  epoch++;
  clearRealmLayerCache(realmId);
  runHooks(realmId);
  // One UPDATE per branch; `physical: false` (a political-only write) leaves physicalVersion, so physical layer and
  // tile URLs stay valid.
  const rows = physical
    ? await db.$queryRaw<
        Array<{ mapVersion: number; status?: string | null }>
      >`UPDATE "realms" SET "mapVersion" = GREATEST("mapVersion" + 1, (extract(epoch from now()))::int), "physicalVersion" = GREATEST("physicalVersion" + 1, (extract(epoch from now()))::int) WHERE "id" = ${realmId} RETURNING "mapVersion", "status"`
    : await db.$queryRaw<
        Array<{ mapVersion: number; status?: string | null }>
      >`UPDATE "realms" SET "mapVersion" = GREATEST("mapVersion" + 1, (extract(epoch from now()))::int) WHERE "id" = ${realmId} RETURNING "mapVersion", "status"`;
  versionMemo.delete(realmId);
  epoch++;
  await dropMapReads();
  // The public map-update stream never names a private draft or unpublished realm
  const row = rows[0];
  const shouldBroadcast = row
    ? row.status === undefined || isRealmPublished(realmId, row.status)
    : isRealmPublished(realmId, undefined);
  if (shouldBroadcast) {
    broadcastMapUpdate("version", undefined, realmId);
  }
  return row?.mapVersion ?? 0;
}

/** For a change that spans realms or has no realm to name (global admin work): every realm's map changed (and every
 * viewer is told). */
export async function invalidateAllRealmMaps(db: AllVersionsWriter): Promise<void> {
  epoch++;
  clearLayerCache();
  runHooks(null);
  await db.$executeRaw`UPDATE "realms" SET "mapVersion" = GREATEST("mapVersion" + 1, (extract(epoch from now()))::int), "physicalVersion" = GREATEST("physicalVersion" + 1, (extract(epoch from now()))::int)`;
  versionMemo.clear();
  epoch++;
  await dropMapReads();
  broadcastMapUpdate("version");
}
