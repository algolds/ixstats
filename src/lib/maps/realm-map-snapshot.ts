/**
 * Rollback snapshots for realm map imports. Before an import writes, `captureMapSnapshot` records the features it
 * is about to touch as they are (every feature of the layer for a replacing import, only the written keys for a
 * merge), which keys do not exist yet, and the linked countries' outline and land area. `restoreMapSnapshot` puts
 * all of it back: prior rows restored (geometry, properties, name, link, active flag), rows the import created
 * deleted, countries' outline and land area restored. Stored gzipped and capped in size (MapImport.snapshot).
 *
 * A world import also retires and creates generated nation slots (Country rows): `slots` holds the retired ones
 * (every scalar column) and the ids of the created ones, so a rollback removes the new slots and puts the old ones back.
 * It also records the realm's generation (`Realm.seed`, `generationParams`) and builds a relief layer, an elevation
 * model, a Terrain picture and a climate: `realm` holds what they were, so a rollback puts the previous world's record
 * and versions back, those whose files are still there.
 */
import { gunzipSync, gzipSync } from "node:zlib";
import { Prisma, type PrismaClient } from "@prisma/client";
import { readClimatePixel } from "~/server/modules/maps/realm-climate-store";
import { rasterVersionDir, rasterVersionExists } from "~/server/modules/maps/realm-rasters.storage";
import { updateRealmSettings } from "~/server/modules/realms/realm-settings";
import { isPostGISAvailable } from "./geo-validation";
import { DEM_LAYER_ID } from "./dem";
import { RELIEF_LAYER_ID, TERRAIN_LAYER_ID, withRasterLayer } from "./raster-tiles";
import type { MapPipelineStep } from "./realm-map-pipeline";
import {
  parseRealmMapSettings,
  withRealmMapSettings,
  type RealmMapSettings,
  type RealmRasterLayer,
} from "./realm-map-settings";

export interface SnapshotRow {
  layerType: string;
  featureId: string;
  geometry: unknown;
  properties: unknown;
  countryId: string | null;
  displayName: string | null;
  isActive: boolean;
  areaSqKm: number | null;
  centroid: unknown;
  boundingBox: unknown;
  neighbors: unknown;
}

export interface SnapshotCountry {
  id: string;
  geometry: unknown;
  centroid: unknown;
  boundingBox: unknown;
  landArea: number | null;
  areaSqMi: number | null;
}

/** A Country row as the snapshot keeps it: the JSON turned its dates into strings. */
type Stored<T> = {
  [K in keyof T]: T[K] extends Date ? string : T[K] extends Date | null ? string | null : T[K];
};
export type SnapshotSlotCountry = Stored<Prisma.CountryGetPayload<object>>;

/**
 * The generated nation slots a world import retired (kept whole), created (their ids) and closed (the ids of the kept
 * slots it made unclaimable; absent in a snapshot taken before it did).
 */
export interface SnapshotSlots {
  retired: SnapshotSlotCountry[];
  created: string[];
  reserved?: string[];
}

/** The raster layers a world import builds from its heights. */
const BUILT_LAYERS = [RELIEF_LAYER_ID, DEM_LAYER_ID, TERRAIN_LAYER_ID] as const;

/**
 * What a world import changes on the realm itself: its generation record, its built raster layers (each one's entry
 * as it was; null when the realm had none; absent when the import leaves it alone, and `dem` and `terrain` in a
 * snapshot taken before they were recorded) and its climate.
 */
export interface SnapshotRealm extends Partial<
  Record<(typeof BUILT_LAYERS)[number], RealmRasterLayer | null>
> {
  /** Absent with `generationParams`: the import leaves the generation record alone. */
  seed?: number | null;
  generationParams?: Prisma.JsonValue;
  /** The recorded climate; null when it had none, absent in a snapshot taken before climates: both remove it. */
  climate?: RealmMapSettings["climate"] | null;
}

export interface MapImportSnapshot {
  version: 1;
  realmId: string;
  rows: SnapshotRow[];
  /** Keys the import created (they did not exist before): deleted on rollback. */
  created: Array<{ layerType: string; featureId: string }>;
  countries: SnapshotCountry[];
  /** World imports only. */
  slots?: SnapshotSlots;
  /** World imports only. */
  realm?: SnapshotRealm;
}

/** Snapshots bigger than this (uncompressed JSON) are not kept: the import then cannot be rolled back. */
export const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;

export interface SnapshotScope {
  layerType: string;
  /** The keys the import writes. */
  keys: readonly string[];
  /** A replacing import: every feature of the layer is recorded. */
  wholeLayer: boolean;
  /** Countries the import links or may change. */
  countryIds: readonly string[];
}

const ROW_SELECT = {
  layerType: true,
  featureId: true,
  geometry: true,
  properties: true,
  countryId: true,
  displayName: true,
  isActive: true,
  areaSqKm: true,
  centroid: true,
  boundingBox: true,
  neighbors: true,
} as const;

export async function captureMapSnapshot(
  db: Pick<PrismaClient, "mapLayer" | "country">,
  realmId: string,
  scopes: readonly SnapshotScope[]
): Promise<MapImportSnapshot> {
  const snapshot: MapImportSnapshot = { version: 1, realmId, rows: [], created: [], countries: [] };
  const countryIds = new Set<string>();
  for (const scope of scopes) {
    const rows = (await db.mapLayer.findMany({
      where: {
        realmId,
        layerType: scope.layerType,
        ...(scope.wholeLayer ? {} : { featureId: { in: [...scope.keys] } }),
      },
      select: ROW_SELECT,
      // Past the guarded client's 1000-row cap: Ixnay has 4068 altitude bands, and a rollback restores only what is here
      take: 50_000,
    })) as SnapshotRow[];
    snapshot.rows.push(...rows);
    const existing = new Set(rows.map((r) => r.featureId));
    for (const key of scope.keys) {
      if (!existing.has(key)) snapshot.created.push({ layerType: scope.layerType, featureId: key });
    }
    for (const row of rows)
      if (row.countryId && (!scope.wholeLayer || scope.keys.includes(row.featureId)))
        countryIds.add(row.countryId);
    for (const id of scope.countryIds) countryIds.add(id);
  }
  if (countryIds.size > 0) {
    snapshot.countries = (await db.country.findMany({
      where: { id: { in: [...countryIds] }, realmId },
      select: {
        id: true,
        geometry: true,
        centroid: true,
        boundingBox: true,
        landArea: true,
        areaSqMi: true,
      },
      take: 50_000,
    })) as SnapshotCountry[];
  }
  return snapshot;
}

/** The snapshot gzipped for storage, or null (with its size) when it is over the cap. */
export function packSnapshot(snapshot: MapImportSnapshot): {
  bytes: Uint8Array<ArrayBuffer> | null;
  size: number;
} {
  const json = JSON.stringify(snapshot);
  const size = Buffer.byteLength(json);
  if (size > MAX_SNAPSHOT_BYTES) return { bytes: null, size };
  const zipped = gzipSync(json);
  return {
    bytes: new Uint8Array(
      zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength)
    ),
    size,
  };
}

export function unpackSnapshot(bytes: Uint8Array): MapImportSnapshot {
  const snapshot = JSON.parse(gunzipSync(bytes).toString("utf8")) as MapImportSnapshot;
  if (snapshot?.version !== 1 || !Array.isArray(snapshot.rows))
    throw new Error("Unreadable map import snapshot");
  return snapshot;
}

const json = (value: unknown) =>
  value === null || value === undefined ? Prisma.JsonNull : (value as Prisma.InputJsonValue);

/** A nullable JSON column's value for a row created again: nothing stored stays SQL NULL, as a new slot's was. */
const columnJson = (value: Prisma.JsonValue | undefined) =>
  value === null || value === undefined ? Prisma.DbNull : value;

export interface RestoreResult {
  restored: number;
  deleted: number;
  countries: number;
  /** World imports only: slots put back, new slots removed, new slots kept because a player holds or claimed them. */
  slots?: { restored: number; removed: number; kept: number };
  /** World imports only: the pipeline steps that make again what was recorded but has lost its files. */
  rebuild?: MapPipelineStep[];
}

/** The realm's generation record, built raster layers and climate now, for a snapshot a world import is about to change. */
export async function captureRealmState(
  db: Pick<PrismaClient, "realm">,
  realmId: string
): Promise<SnapshotRealm> {
  const realm = await db.realm.findUnique({
    where: { id: realmId },
    select: { seed: true, generationParams: true, settings: true },
  });
  const { rasterLayers, climate } = parseRealmMapSettings(realm?.settings);
  const state: SnapshotRealm = {
    seed: realm?.seed ?? null,
    generationParams: realm?.generationParams ?? null,
    climate: climate ?? null,
  };
  for (const id of BUILT_LAYERS) state[id] = rasterLayers?.find((layer) => layer.id === id) ?? null;
  return state;
}

/**
 * A layer entry a snapshot recorded, when its tiles are still on disk. The build keeps only the newest two versions,
 * so after two more worlds the version a rollback would put back is gone: serving it would answer every tile with a
 * 404.
 */
async function withTiles(realmId: string, layer: RealmRasterLayer | null) {
  if (!layer) return null;
  const dir = rasterVersionDir(realmId, layer.id, layer.version);
  return dir && (await rasterVersionExists(dir)) ? layer : null;
}

/** The climate a snapshot recorded, unless its file is gone (the builds keep only the newest two) or damaged. */
async function climateWithFile(realmId: string, climate: SnapshotRealm["climate"]) {
  if (!climate) return null;
  // A read that fails for another reason doesn't show that it is gone
  const pixel = await readClimatePixel(realmId, climate.version, 0, 0).catch(() => undefined);
  return pixel === null ? null : climate;
}

type LayerEntry = [id: string, layer: RealmRasterLayer | null];

/** The raster layers with these entries back, those with none removed; null when that leaves no layer. */
function withEntries(layers: RealmRasterLayer[], entries: readonly LayerEntry[]) {
  const restored = entries.reduce(
    (all, [id, layer]) =>
      layer ? withRasterLayer(all, layer) : all.filter((other) => other.id !== id),
    layers
  );
  return restored.length > 0 ? restored : null;
}

/**
 * The pipeline steps that make again what the files on disk no longer hold. Only an elevation model made from altitude
 * bands (`approximate`): the pipeline reads those, so for a world's own cells it would build another world's heights,
 * and without its model that world's climate would be worked out at sea level. `rebuildRealmRelief` reads the cells.
 */
function lostSteps(state: SnapshotRealm, demBack: boolean, climateBack: boolean) {
  const steps: MapPipelineStep[] = [];
  const demLost = !!state.dem && !demBack;
  if (demLost && state.dem?.approximate) steps.push("relief", "climate");
  if (!demLost && state.climate && !climateBack) steps.push("climate");
  return steps;
}

/**
 * Put the realm's generation record, built raster layers and climate back; its other settings are kept. Answers with
 * the pipeline steps for what has lost its files.
 */
async function restoreRealmState(
  db: Pick<PrismaClient, "realm" | "$queryRaw">,
  realmId: string,
  state: SnapshotRealm
): Promise<MapPipelineStep[]> {
  const realm = await db.realm.findUnique({ where: { id: realmId }, select: { settings: true } });
  if (!realm) return [];
  const entries: LayerEntry[] = [];
  for (const id of BUILT_LAYERS) {
    const layer = state[id];
    if (layer !== undefined) entries.push([id, await withTiles(realmId, layer)]);
  }
  const climate = await climateWithFile(realmId, state.climate);
  await updateRealmSettings(
    db,
    realmId,
    (settings) =>
      withRealmMapSettings(settings, {
        ...(entries.length > 0 && {
          rasterLayers: withEntries(parseRealmMapSettings(settings).rasterLayers ?? [], entries),
        }),
        climate,
      }),
    state.generationParams === undefined
      ? undefined
      : {
          seed: state.seed,
          generationParams:
            state.generationParams === null
              ? Prisma.DbNull
              : (state.generationParams as Prisma.InputJsonValue),
        }
  );
  const demBack = entries.some(([id, layer]) => id === DEM_LAYER_ID && layer !== null);
  return lostSteps(state, demBack, climate !== null);
}

/** The ids among `ids` a player holds or has a claim row for: deleting those would erase the player's claim. */
export async function heldSlots(
  db: Pick<PrismaClient, "country" | "realmClaim">,
  ids: readonly string[]
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const [owned, claimed] = await Promise.all([
    db.country.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, ownerUserId: true },
      take: 50_000,
    }),
    db.realmClaim.findMany({
      where: { countryId: { in: [...ids] } },
      select: { countryId: true },
      take: 50_000,
    }),
  ]);
  const held = new Set<string>();
  for (const country of owned) if (country.ownerUserId) held.add(country.id);
  for (const claim of claimed) if (claim.countryId) held.add(claim.countryId);
  return held;
}

/**
 * Remove the slots the import created, except any a player has claimed. Frees their names and slugs.
 *
 * A world is open to claims once applied, so a claim can arrive while this runs, and deleting a country removes its
 * claims (`RealmClaim.country` cascades). A claim takes a share lock on its country and then on its realm (the
 * foreign keys of RealmClaim), so this takes the locks the same way the apply does (the countries, then the realm)
 * and closes the slots before it asks who holds them: a claim filed already has committed and shows as held, and one
 * that comes later waits for the lock, then finds the slot closed or gone. The slots that are kept are opened again.
 */
async function removeCreatedSlots(tx: Prisma.TransactionClient, snapshot: MapImportSnapshot) {
  const { realmId } = snapshot;
  const ids = snapshot.slots?.created ?? [];
  if (ids.length === 0) return { removed: 0, kept: 0 };
  await tx.$queryRaw`SELECT "id" FROM "Country" WHERE "id" = ANY(${ids}::text[]) AND "realmId" = ${realmId} FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "realms" WHERE "id" = ${realmId} FOR UPDATE`;
  const open = await tx.country.findMany({
    where: { id: { in: ids }, realmId, claimable: true },
    select: { id: true },
    take: 50_000,
  });
  await tx.country.updateMany({ where: { id: { in: ids }, realmId }, data: { claimable: false } });

  const held = await heldSlots(tx, ids);
  const { count } = await tx.country.deleteMany({
    where: { id: { in: ids.filter((id) => !held.has(id)) }, realmId },
  });
  const reopen = open.map((slot) => slot.id).filter((id) => held.has(id));
  if (reopen.length > 0) {
    await tx.country.updateMany({
      where: { id: { in: reopen }, realmId },
      data: { claimable: true },
    });
  }
  return { removed: count, kept: held.size };
}

/** Put back the slots the import retired (scalar columns; their links come back with the map rows). */
async function recreateRetiredSlots(
  db: Pick<PrismaClient, "country">,
  snapshot: MapImportSnapshot
) {
  const retired = snapshot.slots?.retired ?? [];
  const present = new Set(
    (
      await db.country.findMany({
        where: { id: { in: retired.map((row) => row.id) } },
        select: { id: true },
        take: 50_000,
      })
    ).map((row) => row.id)
  );
  const missing = retired.filter((row) => !present.has(row.id));
  if (missing.length === 0) return 0;
  const { count } = await db.country.createMany({
    data: missing.map(({ geometry, centroid, boundingBox, ...scalars }) => ({
      ...scalars,
      geometry: columnJson(geometry),
      centroid: columnJson(centroid),
      boundingBox: columnJson(boundingBox),
    })),
  });
  return count;
}

/** Open again the kept slots the import closed: their borders come back with the map rows. */
async function reopenReservedSlots(tx: Prisma.TransactionClient, snapshot: MapImportSnapshot) {
  const reserved = snapshot.slots?.reserved ?? [];
  if (reserved.length === 0) return;
  await tx.country.updateMany({
    where: { id: { in: reserved }, realmId: snapshot.realmId, ownerUserId: null },
    data: { claimable: true },
  });
}

/** Put a realm's map back as the snapshot recorded it. Batches of rows, each in its own transaction. */
export async function restoreMapSnapshot(
  db: PrismaClient,
  snapshot: MapImportSnapshot,
  options: { batchSize?: number; transactionTimeoutMs?: number } = {}
): Promise<RestoreResult> {
  const { realmId } = snapshot;
  const batchSize = Math.max(1, options.batchSize ?? 20);
  const timeout = options.transactionTimeoutMs ?? 60_000;
  const postgis = await isPostGISAvailable(db);
  const result: RestoreResult = { restored: 0, deleted: 0, countries: 0 };

  // Slots first: the new ones go (their names and slugs are free again), the old ones come back for the rows to link
  // to. One transaction, so a failure leaves the slots as they were rather than the new ones gone and the old not back
  if (snapshot.slots) {
    result.slots = await db.$transaction(
      async (tx) => {
        const { removed, kept } = await removeCreatedSlots(tx, snapshot);
        const restored = await recreateRetiredSlots(tx, snapshot);
        await reopenReservedSlots(tx, snapshot);
        return { restored, removed, kept };
      },
      { timeout, maxWait: timeout }
    );
  }

  for (let i = 0; i < snapshot.rows.length; i += batchSize) {
    const batch = snapshot.rows.slice(i, i + batchSize);
    await db.$transaction(
      async (tx) => {
        for (const row of batch) {
          const data = {
            geometry: row.geometry as Prisma.InputJsonValue,
            properties: (row.properties ?? {}) as Prisma.InputJsonValue,
            countryId: row.countryId,
            displayName: row.displayName,
            isActive: row.isActive,
            areaSqKm: row.areaSqKm,
            centroid: json(row.centroid),
            boundingBox: json(row.boundingBox),
            neighbors: json(row.neighbors),
          };
          const saved = await tx.mapLayer.upsert({
            where: {
              realmId_layerType_featureId: {
                realmId,
                layerType: row.layerType,
                featureId: row.featureId,
              },
            },
            update: data,
            create: { ...data, realmId, layerType: row.layerType, featureId: row.featureId },
            select: { id: true },
          });
          if (postgis && row.geometry) {
            await tx.$executeRawUnsafe(
              `UPDATE map_layers SET geom_postgis = ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)) WHERE id = $1`,
              saved.id,
              JSON.stringify(row.geometry)
            );
          }
        }
      },
      { timeout, maxWait: timeout }
    );
    result.restored += batch.length;
  }

  for (const layerType of new Set(snapshot.created.map((c) => c.layerType))) {
    const keys = snapshot.created.filter((c) => c.layerType === layerType).map((c) => c.featureId);
    const { count } = await db.mapLayer.deleteMany({
      where: { realmId, layerType, featureId: { in: keys } },
    });
    result.deleted += count;
  }

  for (const country of snapshot.countries) {
    await db.country.update({
      where: { id: country.id },
      data: {
        geometry: json(country.geometry),
        centroid: json(country.centroid),
        boundingBox: json(country.boundingBox),
        landArea: country.landArea,
        areaSqMi: country.areaSqMi,
      },
    });
    result.countries++;
  }
  if (snapshot.realm) result.rebuild = await restoreRealmState(db, realmId, snapshot.realm);
  return result;
}
