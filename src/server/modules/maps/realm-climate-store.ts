/**
 * A realm's stored climate grid (`~/lib/worldgen/climate-grid`): uncompressed int16 with a fixed layout, so one place
 * reads a few bytes of it.
 *
 * File: `<MAP_RASTER_DIR>/<realmId>/_climate/<version>.bin`, beside the realm's raster tiles; the folder starts with
 * an underscore, which no raster layer id can. A file that is missing or not exactly a grid long reads as null; any
 * other read error is passing, and is thrown. Server only.
 */
import { mkdir, open, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { CLIMATE_GRID, type ClimateGrid } from "~/lib/worldgen/climate-grid";
import { realmRasterDir } from "./realm-rasters.storage";

const DIR = "_climate";
const SUFFIX = ".bin";
const VERSION = /^[a-f0-9]{16}$/;
const PIXEL_BYTES = CLIMATE_GRID.values * Int16Array.BYTES_PER_ELEMENT;
const FILE_BYTES = CLIMATE_GRID.width * CLIMATE_GRID.height * PIXEL_BYTES;

function climateDir(realmId: string): string | null {
  const root = realmRasterDir(realmId);
  return root && path.join(/*turbopackIgnore: true*/ root, DIR);
}

function climateFile(realmId: string, version: string): string | null {
  const dir = climateDir(realmId);
  return dir && VERSION.test(version)
    ? path.join(/*turbopackIgnore: true*/ dir, `${version}${SUFFIX}`)
    : null;
}

/**
 * The file's int16 values, on the same memory where it is aligned: a grid is 13 MB. Every machine this runs on is
 * little-endian, as the file is.
 */
const int16Of = (bytes: Uint8Array): Int16Array =>
  bytes.byteOffset % Int16Array.BYTES_PER_ELEMENT === 0
    ? new Int16Array(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength / Int16Array.BYTES_PER_ELEMENT
      )
    : new Int16Array(new Uint8Array(bytes).buffer);

export async function saveClimateFile(
  realmId: string,
  version: string,
  grid: ClimateGrid
): Promise<void> {
  const file = climateFile(realmId, version);
  if (!file) throw new Error(`Not a valid realm id or climate version: ${realmId}, ${version}`);
  const temporary = `${file}.${process.pid}.tmp`;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(temporary, new Uint8Array(grid.buffer, grid.byteOffset, grid.byteLength));
  await rename(temporary, file);
}

function nullIfMissing(error: NodeJS.ErrnoException): null {
  if (error.code === "ENOENT") return null;
  throw error;
}

/** The 25 values of the pixel in column `x`, row `y`. */
export async function readClimatePixel(
  realmId: string,
  version: string,
  x: number,
  y: number
): Promise<Int16Array | null> {
  const file = climateFile(realmId, version);
  const inside = (value: number, size: number) =>
    Number.isInteger(value) && value >= 0 && value < size;
  if (!file || !inside(x, CLIMATE_GRID.width) || !inside(y, CLIMATE_GRID.height)) return null;
  const handle = await open(file).catch(nullIfMissing);
  if (!handle) return null;
  try {
    if ((await handle.stat()).size !== FILE_BYTES) return null;
    const bytes = new Uint8Array(PIXEL_BYTES);
    const at = (y * CLIMATE_GRID.width + x) * PIXEL_BYTES;
    const { bytesRead } = await handle.read(bytes, 0, PIXEL_BYTES, at);
    return bytesRead === PIXEL_BYTES ? int16Of(bytes) : null;
  } finally {
    await handle.close();
  }
}

export async function readClimateFile(
  realmId: string,
  version: string
): Promise<ClimateGrid | null> {
  const file = climateFile(realmId, version);
  const bytes = file && (await readFile(file).catch(nullIfMissing));
  return bytes && bytes.length === FILE_BYTES ? int16Of(bytes) : null;
}

/** Removes every file of the realm's but the versions in `keep`. */
export async function pruneClimateFiles(realmId: string, keep: readonly string[]): Promise<void> {
  const dir = climateDir(realmId);
  if (!dir) return;
  const kept = new Set(keep.map((version) => `${version}${SUFFIX}`));
  for (const name of await readdir(dir).catch(() => [])) {
    if (!kept.has(name)) {
      await rm(path.join(/*turbopackIgnore: true*/ dir, name), { force: true });
    }
  }
}
