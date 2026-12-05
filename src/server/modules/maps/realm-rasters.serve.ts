/**
 * Serving a realm's raster map art (`/api/map-rasters`): a tile or the legend of one built version of a layer,
 * with the realm's tile access rules. The URL names the version, so a published realm's files never change
 * under it and are cached for a year as immutable. Server only.
 */
import { randomBytes } from "node:crypto";
import { access, mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { RASTER_TILE_SIZE } from "~/lib/maps/raster-tiles";
import { MERCATOR_MAX_LAT } from "~/lib/maps/realm-map-settings";
import { PRIVATE_TILE_CACHE, resolveTileRealm } from "./realm-tile-access";
import { createRenderLimiter, RenderBusyError } from "./render-limits";
import {
  flatRasterTileFile,
  landDemTileFile,
  rasterTileFile,
  rasterVersionDir,
  rasterVersionExists,
  readRasterFile,
} from "./realm-rasters.storage";

const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";
const SLUG_CACHE = "public, max-age=300";

const notFound = () =>
  new NextResponse(null, { status: 404, headers: { "Cache-Control": PRIVATE_TILE_CACHE } });

const rasterComposeLimiter = createRenderLimiter(4, 16);
const composeInFlight = new Map<string, Promise<Uint8Array | null>>();

function dedupeCompose(key: string, work: () => Promise<Uint8Array | null>): Promise<Uint8Array | null> {
  const existing = composeInFlight.get(key);
  if (existing) return existing;
  const promise = rasterComposeLimiter.run(work).finally(() => {
    if (composeInFlight.get(key) === promise) composeInFlight.delete(key);
  });
  composeInFlight.set(key, promise);
  return promise;
}

async function zoomDirExists(dir: string, z: number): Promise<boolean> {
  try {
    await access(path.join(dir, String(z)));
    return true;
  } catch {
    return false;
  }
}

export interface RasterRef {
  realm: string;
  layer: string;
  version: string;
}

let transparentTile: Promise<Uint8Array> | undefined;

/** A fully transparent 256 px WebP tile, built the first time it is asked for and kept for the process. */
export function transparentRasterTile(): Promise<Uint8Array> {
  transparentTile ??= import("sharp")
    .then(({ default: sharp }) =>
      sharp({
        create: {
          width: RASTER_TILE_SIZE,
          height: RASTER_TILE_SIZE,
          channels: 4,
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        },
      })
        .webp({ quality: 70, alphaQuality: 60 })
        .toBuffer()
    )
    .catch((err: Error) => {
      transparentTile = undefined;
      throw err;
    });
  return transparentTile;
}

/** Written beside its file and renamed into place; a failed write only costs a rebuild next time. */
async function keepFile(file: string, bytes: Uint8Array): Promise<void> {
  const temporary = `${file}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(temporary, bytes);
    await rename(temporary, file);
  } catch (err) {
    await rm(temporary, { force: true });
    console.error(`[map-rasters] ${file} not stored`, err);
  }
}

/**
 * A flat map's raster tile z/x/y (Plate Carrée, flat-projection.ts), composed from the version's Web Mercator
 * tiles at the same zoom: columns are the same in both, and each row reads the Mercator row at its latitude.
 * Missing Mercator tiles (a layer built without its empty ones) read as transparent. Kept in `flat/` once built.
 * An elevation model (`dem`) is copied exact: lossless, and its rows past ±85.05° repeat the last Mercator row
 * (blank would read as 32 km down).
 */
// ponytail: rows past ±85.05° stay blank, as the Mercator tiles end there; build flat pyramids from the source image if the polar strips of art matter
export async function composeFlatRasterTile(
  dir: string,
  z: number,
  x: number,
  y: number,
  dem = false
): Promise<Uint8Array | null> {
  const out = flatRasterTileFile(dir, z, x, y);
  if (!out) return null;
  if (!(await zoomDirExists(dir, z))) return null;
  return dedupeCompose(`flat:${out}:${dem ? 1 : 0}`, async () => {
    const { default: sharp } = await import("sharp");
    const size = RASTER_TILE_SIZE;
    const worldPx = size * 2 ** z;
    const decoded = new Map<number, Promise<Buffer | null>>();
    const mercatorTile = (ty: number) => {
      if (!decoded.has(ty)) {
        const file = rasterTileFile(dir, z, x, ty);
        decoded.set(
          ty,
          (file ? readRasterFile(file) : Promise.resolve(null)).then((bytes) =>
            bytes ? sharp(bytes).ensureAlpha().raw().toBuffer() : null
          )
        );
      }
      return decoded.get(ty)!;
    };
    const pixels = Buffer.alloc(size * size * 4);
    let anySource = false;
    for (let r = 0; r < size; r++) {
      // In carrier space a row's Mercator y is its true latitude, in radians
      const trueLat = Math.PI * (1 - (2 * (y * size + r + 0.5)) / worldPx);
      const edge = (MERCATOR_MAX_LAT * Math.PI) / 180 - 1e-6;
      if (Math.abs(trueLat) >= edge && !dem) continue;
      const lat = Math.max(-edge, Math.min(edge, trueLat));
      const mercatorY = ((1 - Math.log(Math.tan(Math.PI / 4 + lat / 2)) / Math.PI) / 2) * worldPx;
      const ty = Math.floor(mercatorY / size);
      const row = Math.floor(mercatorY) - ty * size;
      const source = await mercatorTile(ty);
      if (source) {
        anySource = true;
        source.copy(pixels, r * size * 4, row * size * 4, (row + 1) * size * 4);
      }
    }
    if (!anySource) return null;
    const bytes = new Uint8Array(
      await sharp(pixels, { raw: { width: size, height: size, channels: 4 } })
        .webp(dem ? { lossless: true, effort: 2 } : { quality: 90, alphaQuality: 100, effort: 4 })
        .toBuffer()
    );
    await keepFile(out, bytes);
    return bytes;
  });
}

/** Terrarium RGB of 0 m: `R·256 + G + B/256 − 32768` with R = 128. */
const SEA_LEVEL_RGB = [128, 0, 0] as const;

/**
 * An elevation model tile z/x/y (`flat`: the flat map's) with every height below sea level raised to 0, so the
 * hillshade and 3D terrain leave the sea flat while the colour relief still reads the sea floor from the full tile.
 * Read from the version's own tile (a flat one composed first if this version predates them); kept in `land/`.
 */
export async function composeLandDemTile(
  dir: string,
  z: number,
  x: number,
  y: number,
  flat: boolean
): Promise<Uint8Array | null> {
  const out = landDemTileFile(dir, z, x, y, flat);
  const source = flat ? flatRasterTileFile(dir, z, x, y) : rasterTileFile(dir, z, x, y);
  if (!out || !source) return null;
  const bytes =
    (await readRasterFile(source)) ??
    (flat ? await composeFlatRasterTile(dir, z, x, y, true) : null);
  if (!bytes) return null;
  return dedupeCompose(`land:${out}`, async () => {
    const { default: sharp } = await import("sharp");
    const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true });
    for (let i = 0; i < data.length; i += info.channels) {
      // Below sea level: R < 128 (whole metres under 32768)
      if (data[i]! < SEA_LEVEL_RGB[0]) {
        data[i] = SEA_LEVEL_RGB[0];
        data[i + 1] = SEA_LEVEL_RGB[1];
        data[i + 2] = SEA_LEVEL_RGB[2];
      }
    }
    const land = new Uint8Array(
      await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
        .webp({ lossless: true, effort: 2 })
        .toBuffer()
    );
    await keepFile(out, land);
    return land;
  });
}

/**
 * The file `pick` names in the layer version's folder (null: not a file of it), if the viewer may see it. With
 * `transparentWhenMissing`, a file missing from a built version is a transparent tile instead of a 404 (a layer
 * built without its empty tiles); with `compose`, it is built from the version (a flat tile) instead.
 */
export async function serveRealmRaster(
  ref: RasterRef,
  pick: (versionDir: string) => string | null,
  {
    transparentWhenMissing = false,
    compose,
    previewToken,
  }: {
    transparentWhenMissing?: boolean;
    compose?: (versionDir: string) => Promise<Uint8Array | null>;
    previewToken?: string | null;
  } = {}
): Promise<NextResponse> {
  // Refuse a malformed realm, layer, version or tile from the URL before any realm lookup
  const requested = rasterVersionDir(ref.realm, ref.layer, ref.version);
  if (!requested || !pick(requested)) return notFound();
  try {
    const target = await resolveTileRealm(ref.realm, previewToken);
    if (!target) return notFound();
    const dir = rasterVersionDir(target.id, ref.layer, ref.version);
    const file = dir && pick(dir);
    if (!dir || !file) return notFound();
    const found = await readRasterFile(file);
    const exists = found === null && (await rasterVersionExists(dir));
    const bytes =
      found ??
      (exists && compose ? await compose(dir) : null) ??
      (exists && transparentWhenMissing ? await transparentRasterTile() : null);
    if (!bytes) return notFound();
    const cacheControl =
      target.access !== "public"
        ? PRIVATE_TILE_CACHE
        : ref.realm === target.id
          ? IMMUTABLE_CACHE
          : SLUG_CACHE;
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": cacheControl,
      },
    });
  } catch (err) {
    if (err instanceof RenderBusyError) {
      return new NextResponse(null, {
        status: 503,
        headers: { "Retry-After": String(err.retryAfterSec), "Cache-Control": "no-store" },
      });
    }
    console.error(`[map-rasters] ${ref.realm}/${ref.layer}/${ref.version} failed`, err);
    return new NextResponse(null, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}

/** A tile coordinate from the URL: digits only, else NaN (which no tile has). */
export const tileCoord = (segment: string) => (/^\d{1,3}$/.test(segment) ? Number(segment) : NaN);
