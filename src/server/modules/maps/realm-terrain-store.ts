/**
 * The store of a synthesized height grid for a hand-drawn realm (scripts/terrain, applied with apply-terrain.ts).
 * The grid is only valid for the altitude bands it was made from, so its file is named by a fingerprint of those
 * bands: when the bands are edited the fingerprint no longer matches, nothing is loaded, and the DEM falls back to
 * the band ramp (realm-dem.ts) instead of serving a stale grid.
 *
 * File: `<MAP_RASTER_DIR>/<realmId>/_terrain/<fingerprint>.f32.gz`, gzip of a 16-byte header ("IXT1", uint32 width,
 * uint32 height, uint32 reserved 0, little-endian) then width x height Float32 metres, row-major from the north
 * (copied as the host holds them: every host this runs on is little-endian). The folder starts with an underscore,
 * which no raster layer id can (`RealmRasterLayerSchema`), so it never collides with a layer's tiles.
 * One file per realm. Server only.
 *
 * What the fingerprint covers: the bands' shapes and band properties, the zone limits they resolve to (a feature
 * without its own limits takes the canonical ones, `ELEVATION_ZONES`) and `TERRAIN_FORMAT_VERSION`. What it does not:
 * the `sharp` build that drew the bands. A production `sharp` that differs from the dev machine's could shift a pixel
 * on a band edge; that pixel stays within the band tolerance (the quality metric's +-0.5 m), so a difference of that
 * kind is harmless and cannot be detected here. Rivers and lakes are not covered either (spec ruling 6): a grid is
 * about the bands, and moving a river does not invalidate it.
 */
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Feature, Geometry } from "geojson";
import { bandZone } from "~/lib/worldgen/land-mask";
import type { HeightGrid } from "~/lib/worldgen/relief";
import { realmRasterDir } from "./realm-rasters.storage";
import { resolvedZoneLimits } from "./realm-relief.bands";

const MAGIC = "IXT1";
const HEADER_BYTES = 16;
const BYTES_PER_PIXEL = 4;
/** Larger than any grid this app makes (8192 x 4096 is 134 MB); stops a corrupt file from filling memory. */
const MAX_BODY_BYTES = 512 * 1024 * 1024;
const FINGERPRINT = /^[a-f0-9]{16}$/;
const FILE_SUFFIX = ".f32.gz";
const TERRAIN_DIR = "_terrain";
/** A temporary file of an interrupted save: `<fingerprint>.f32.gz.<pid>.tmp`. */
const STALE_TEMPORARY = /\.f32\.gz\.\d+\.tmp$/;

/**
 * Bump on any change to the synthesis, the file format or the way bands are drawn that makes a stored grid wrong for
 * the same bands: every stored grid then stops matching and the DEM goes back to the ramp until grids are made again.
 */
export const TERRAIN_FORMAT_VERSION = "terrain-1";

/** The properties that decide a band's zone and limits (`bandZone`, `zoneLimits`); names and ids never matter. */
const BAND_PROPERTIES = [
  "zone",
  "zoneId",
  "ixmap-subgroup",
  "fill",
  "_fillColor",
  "elevationMin",
  "elevationMax",
] as const;

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** JSON with every object's keys sorted: the same value gives the same text on any machine. */
function canonical(value: Json): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k]!)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function bandRecord(feature: Feature<Geometry | null>): string {
  const props = feature.properties ?? {};
  const kept: { [key: string]: Json } = {};
  for (const key of BAND_PROPERTIES) {
    if (props[key] !== undefined) kept[key] = props[key] as Json;
  }
  return canonical({ geometry: feature.geometry as Json, properties: kept });
}

/**
 * A fingerprint (16 hex) of the bands a realm's relief is drawn from: `TERRAIN_FORMAT_VERSION`, the limits of the
 * nine zones as `rasterizeBands` resolves them (these can come from the canonical zones or from the first feature of
 * a zone that carries its own, so they follow the order of `features`, which loaders keep stable by feature id), and
 * each band feature's geometry and band properties, sorted so row order does not matter for those. Features that are
 * not bands are left out, as the rasteriser does.
 */
export function bandsFingerprint(features: readonly Feature<Geometry | null>[]): string {
  const records = features.filter((f) => bandZone(f) !== null).map(bandRecord);
  records.sort();
  const zones = resolvedZoneLimits(features).map((z) => `${z.min}:${z.max}`);
  return createHash("sha256")
    .update([TERRAIN_FORMAT_VERSION, zones.join(","), ...records].join("\n"))
    .digest("hex")
    .slice(0, 16);
}

/** The file's bytes for a grid: gzip of the header and the Float32 metres. */
export function encodeTerrainFile(grid: HeightGrid): Uint8Array {
  const { width, height, metres } = grid;
  if (metres.length !== width * height) {
    throw new Error(`Terrain grid ${width}×${height} holds ${metres.length} heights`);
  }
  const body = Buffer.alloc(HEADER_BYTES + metres.length * BYTES_PER_PIXEL);
  body.write(MAGIC, 0, "latin1");
  body.writeUInt32LE(width, 4);
  body.writeUInt32LE(height, 8);
  body.set(new Uint8Array(metres.buffer, metres.byteOffset, metres.byteLength), HEADER_BYTES);
  return gzipSync(body);
}

function inflate(bytes: Uint8Array, limit: number): Buffer {
  try {
    return gunzipSync(bytes, { maxOutputLength: limit });
  } catch (error) {
    // Read by shape, not instanceof: an error from node:zlib can come from another realm (a test sandbox)
    const { code, message } = error as NodeJS.ErrnoException;
    if (code === "ERR_BUFFER_TOO_LARGE") {
      throw new Error(`Terrain file is larger than the limit of ${limit} bytes`, { cause: error });
    }
    throw new Error(`Terrain file is truncated or corrupt (${message ?? "unreadable"})`, {
      cause: error,
    });
  }
}

/** The grid in a terrain file's bytes; throws an Error naming the problem for a bad magic, size or truncation. */
export function parseTerrainFile(bytes: Uint8Array, limit = MAX_BODY_BYTES): HeightGrid {
  const body = inflate(bytes, limit);
  if (body.length < HEADER_BYTES) {
    throw new Error(
      `Terrain file is truncated: ${body.length} bytes, its header needs ${HEADER_BYTES}`
    );
  }
  if (body.toString("latin1", 0, 4) !== MAGIC) {
    throw new Error(`Terrain file has a bad magic, expected ${MAGIC}`);
  }
  const width = body.readUInt32LE(4);
  const height = body.readUInt32LE(8);
  const expected = HEADER_BYTES + width * height * BYTES_PER_PIXEL;
  if (width === 0 || height === 0 || body.length !== expected) {
    throw new Error(
      `Terrain file is the wrong size: its ${width}×${height} header needs ${expected} bytes, it holds ${body.length}`
    );
  }
  const metres = new Float32Array(width * height);
  new Uint8Array(metres.buffer).set(body.subarray(HEADER_BYTES));
  return { width, height, metres };
}

function terrainDir(realmId: string): string | null {
  const dir = realmRasterDir(realmId);
  return dir && path.join(/*turbopackIgnore: true*/ dir, TERRAIN_DIR);
}

/** The path a realm's grid for these bands is stored at, or null for an invalid realm id or fingerprint. */
function terrainFile(realmId: string, fingerprint: string): string | null {
  const dir = terrainDir(realmId);
  return dir && FINGERPRINT.test(fingerprint)
    ? path.join(/*turbopackIgnore: true*/ dir, `${fingerprint}${FILE_SUFFIX}`)
    : null;
}

/** Store a realm's synthesized grid for the bands with this fingerprint; the realm's older grid is removed. */
export async function saveSynthesizedTerrain(
  realmId: string,
  fingerprint: string,
  grid: HeightGrid
): Promise<string> {
  const file = terrainFile(realmId, fingerprint);
  if (!file)
    throw new Error(`Not a valid realm id or bands fingerprint: ${realmId}, ${fingerprint}`);
  const dir = path.dirname(file);
  const temporary = `${file}.${process.pid}.tmp`;
  await mkdir(dir, { recursive: true });
  await writeFile(temporary, encodeTerrainFile(grid));
  await rename(temporary, file);
  for (const name of await readdir(dir)) {
    const older = name.endsWith(FILE_SUFFIX) && name !== path.basename(file);
    if (older || STALE_TEMPORARY.test(name)) {
      await rm(path.join(/*turbopackIgnore: true*/ dir, name), { force: true });
    }
  }
  return file;
}

/** A missing file is no grid; any other read error (permissions, a directory in its place) is a problem to report. */
function missingAsNull(error: NodeJS.ErrnoException): null {
  if (error.code === "ENOENT") return null;
  throw error;
}

/** Whether the realm has a stored grid for any bands: a cheap look, so realms without one never need a fingerprint. */
export async function hasSynthesizedTerrain(realmId: string): Promise<boolean> {
  const dir = terrainDir(realmId);
  const names = dir ? await readdir(dir).catch(() => [] as string[]) : [];
  return names.some((name) => name.endsWith(FILE_SUFFIX));
}

/** The realm's grid for the bands with this fingerprint; null when there is none. Throws for a damaged file. */
export async function loadSynthesizedTerrain(
  realmId: string,
  fingerprint: string
): Promise<HeightGrid | null> {
  const file = terrainFile(realmId, fingerprint);
  const bytes = file && (await readFile(file).catch(missingAsNull));
  return bytes ? parseTerrainFile(bytes) : null;
}
