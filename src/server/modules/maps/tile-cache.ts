/**
 * The vector tile cache (`/api/map-tiles`): a realm's decorative tiles are rendered by PostGIS once per physical version
 * and kept on disk as `<MAP_TILE_DIR>/<realmId>/f<format>/<version>/<layer>/<z>/<x>/<y>.pbf` (`format` is
 * TILE_FORMAT_VERSION), behind a small in-memory LRU. A version bump or a format bump is a new folder and a new URL,
 * so nothing is ever invalidated. Old folders are removed a day after a newer version was ready, by the `map-tiles`
 * cron job (tile-prerender.ts), which also renders the low zooms ahead of the first visitor, and, so the disk cannot
 * fill when that job is off, by the web process itself once an hour per realm after it renders a tile
 * (sweepStaleTileVersions). Every process that serves or renders tiles (the web app, the IxWorld standalone, the cron
 * worker) must share one `MAP_TILE_DIR` in production (their working directories differ). Every path segment is
 * checked before it is joined, so a request can never reach outside the root. Server only.
 */
import { randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { isTileCoord, parseTileLayerKey, type TileLayerKey } from "~/lib/maps/decorative-tiles";
import { ByteBoundedCache } from "~/lib/cache/byte-bounded-cache";
import { TILE_FORMAT_VERSION } from "~/lib/maps/tile-format";

const REALM_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** The realm's folder holding this build's tile format; another format's tiles sit in a sibling folder. */
const FORMAT_DIR = `f${TILE_FORMAT_VERSION}`;
const FORMAT_DIR_NAME = /^f\d+$/;
const DONE_MARKER = ".done";
const MEMORY_BYTES = 32 * 1024 * 1024;
/** Tiles never change under their key, so this only bounds how long an idle one is kept. */
const MEMORY_TTL_MS = 60 * 60 * 1000;
/** How long a version's folder outlives the next version's readiness (open tabs still ask for the old URLs). */
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
/** The web process cleans a realm's old folders at most this often. */
const SWEEP_EVERY_MS = 60 * 60 * 1000;

/** Where the tiles live: `MAP_TILE_DIR`, else `data/cache/map-tiles` under the app (gitignored). */
export function mapTileDir(): string {
  return (
    process.env.MAP_TILE_DIR ||
    path.join(/*turbopackIgnore: true*/ process.cwd(), "data", "cache", "map-tiles")
  );
}

/** A tile of a realm's map at one version: realm id, version, layer (or its flat tiles, `<layer>.flat`), z, x, y. */
export type TileArgs = readonly [
  realmId: string,
  version: number,
  layer: TileLayerKey,
  z: number,
  x: number,
  y: number,
];

function realmDir(realmId: string): string | null {
  return REALM_ID.test(realmId) ? path.join(/*turbopackIgnore: true*/ mapTileDir(), realmId) : null;
}

function formatDir(realmId: string): string | null {
  const dir = realmDir(realmId);
  return dir && path.join(/*turbopackIgnore: true*/ dir, FORMAT_DIR);
}

function versionDir(realmId: string, version: number): string | null {
  const dir = formatDir(realmId);
  return dir && Number.isSafeInteger(version) && version >= 0
    ? path.join(/*turbopackIgnore: true*/ dir, String(version))
    : null;
}

/** The tile's file, or null when any part of the address is not one a tile has. */
function tileFile(...[realmId, version, layer, z, x, y]: TileArgs): string | null {
  const dir = versionDir(realmId, version);
  if (!dir || !parseTileLayerKey(layer) || !isTileCoord(z, x, y)) return null;
  return path.join(/*turbopackIgnore: true*/ dir, layer, String(z), String(x), `${y}.pbf`);
}

const memory = new ByteBoundedCache<Buffer>({
  maxBytes: MEMORY_BYTES,
  defaultTtlMs: MEMORY_TTL_MS,
});

/** The tile's bytes (empty for a tile with nothing in it), or null when it is not cached. */
export async function readTile(
  realmId: string,
  version: number,
  layer: TileLayerKey,
  z: number,
  x: number,
  y: number
): Promise<Buffer | null> {
  const file = tileFile(realmId, version, layer, z, x, y);
  if (!file) return null;
  const hot = memory.get(file);
  if (hot) return hot;
  try {
    const bytes = await readFile(file);
    memory.set(file, bytes, bytes.length);
    return bytes;
  } catch (err) {
    // The cache is only an optimisation: a file that cannot be read is a miss
    if ((err as NodeJS.ErrnoException).code !== "ENOENT")
      console.error("[map-tiles] read failed", err);
    return null;
  }
}

/** Store a tile: written beside its file and renamed into place, so a reader never sees half of one. */
export async function writeTile(
  realmId: string,
  version: number,
  layer: TileLayerKey,
  z: number,
  x: number,
  y: number,
  bytes: Uint8Array
): Promise<void> {
  const file = tileFile(realmId, version, layer, z, x, y);
  if (!file) throw new Error("invalid tile");
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await writeFile(temporary, bytes);
    await rename(temporary, file);
  } catch (err) {
    await rm(temporary, { force: true });
    throw err;
  }
  const kept = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  memory.set(file, kept, kept.length);
}

/** What `getTile` needs from its caller: the renderer and the realm's current physical version (read on a miss only). */
export interface TileOrigin {
  render: () => Promise<Uint8Array>;
  currentVersion: () => Promise<number>;
}

/** A tile's bytes and whether they are the content of the version in its URL (so safe to cache for good). */
export interface TileResult {
  bytes: Buffer;
  cacheable: boolean;
}

const inflight = new Map<string, Promise<Buffer>>();

/** Render a missing tile and store it; requests for the same tile that arrive meanwhile share the render. */
function renderOnce(key: TileArgs, render: () => Promise<Uint8Array>): Promise<Buffer> {
  const id = key.join("/");
  const running = inflight.get(id);
  if (running) return running;
  const started = (async () => {
    // Another request may have stored it since this one missed
    const stored = await readTile(...key);
    if (stored) return stored;
    const bytes = Buffer.from(await render());
    await writeTile(...key, bytes).then(
      () => {
        // Off the response's path: a failed cleanup costs nothing but a log line
        sweepStaleTileVersions(key[0], key[1]).catch((err: Error) =>
          console.error(`[map-tiles] cleanup of ${key[0]} failed`, err)
        );
      },
      (err: Error) => console.error(`[map-tiles] ${id} not stored`, err)
    );
    return bytes;
  })().finally(() => inflight.delete(id));
  inflight.set(id, started);
  return started;
}

/**
 * The tile for a URL's version. A cached tile is served as is. On a miss the version is compared with the realm's
 * current one: the current version's tile is rendered once and stored; a version the realm has not reached is null
 * (a made-up URL must not fill the disk); an older version (an open tab that has not seen the edit) gets the
 * current version's tile, from its cache or rendered once into it, and is not cacheable under the old URL.
 */
export async function getTile(key: TileArgs, source: TileOrigin): Promise<TileResult | null> {
  const hit = await readTile(...key);
  if (hit) return { bytes: hit, cacheable: true };
  const current = await source.currentVersion();
  const [realmId, version, ...tile] = key;
  if (version > current) return null;
  const bytes = await renderOnce([realmId, current, ...tile], source.render);
  return { bytes, cacheable: version === current };
}

/** Whether the cron job finished pre-rendering the version's low zooms. */
export async function isTileVersionDone(realmId: string, version: number): Promise<boolean> {
  const dir = versionDir(realmId, version);
  return (
    !!dir &&
    (await stat(path.join(dir, DONE_MARKER)).then(
      () => true,
      () => false
    ))
  );
}

export async function markTileVersionDone(realmId: string, version: number): Promise<void> {
  const dir = versionDir(realmId, version);
  if (!dir) throw new Error("invalid tile version");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, DONE_MARKER), "");
}

/** When a version's folder was ready: its marker's time, else the folder's; never (Infinity) when it is gone. */
async function readyAt(dir: string): Promise<number> {
  const marker = await stat(path.join(dir, DONE_MARKER)).catch(() => null);
  const info = marker ?? (await stat(dir).catch(() => null));
  return info?.mtimeMs ?? Number.POSITIVE_INFINITY;
}

/**
 * Remove the realm's folders of versions below `currentVersion` once the next folder up was ready more than a day
 * ago (the newest old version has none above it and is judged by its own time), and the folders of other tile
 * formats once untouched for a day. Returns how many folders went.
 */
export async function removeStaleTileVersions(
  realmId: string,
  currentVersion: number,
  now = Date.now()
): Promise<number> {
  const root = realmDir(realmId);
  const dir = formatDir(realmId);
  if (!root || !dir) return 0;
  const versions = (await readdir(/*turbopackIgnore: true*/ dir).catch(() => [] as string[]))
    .filter((name) => /^\d+$/.test(name))
    .map(Number);
  versions.sort((a, b) => a - b);
  let removed = 0;
  for (const [i, version] of versions.entries()) {
    if (version >= currentVersion) break;
    const folder = (v: number) => path.join(/*turbopackIgnore: true*/ dir, String(v));
    if (now - (await readyAt(folder(versions[i + 1] ?? version))) <= STALE_AFTER_MS) continue;
    await rm(folder(version), { recursive: true, force: true });
    removed++;
  }
  for (const name of await readdir(/*turbopackIgnore: true*/ root).catch(() => [] as string[])) {
    if (name === FORMAT_DIR || !FORMAT_DIR_NAME.test(name)) continue;
    if (now - (await readyAt(path.join(/*turbopackIgnore: true*/ root, name))) <= STALE_AFTER_MS) {
      continue;
    }
    await rm(path.join(/*turbopackIgnore: true*/ root, name), { recursive: true, force: true });
    removed++;
  }
  return removed;
}

const lastSweep = new Map<string, number>();

/**
 * The web process's own cleanup, so the disk cannot fill when the `map-tiles` cron job is off: after it stores a
 * tile of `currentVersion` it removes the realm's outlived versions (removeStaleTileVersions), at most once an hour
 * per realm. Null when this realm was swept less than an hour ago.
 */
export async function sweepStaleTileVersions(
  realmId: string,
  currentVersion: number,
  now = Date.now()
): Promise<number | null> {
  const last = lastSweep.get(realmId);
  if (last !== undefined && now - last < SWEEP_EVERY_MS) return null;
  lastSweep.set(realmId, now);
  return removeStaleTileVersions(realmId, currentVersion, now);
}
