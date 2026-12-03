/**
 * Where a realm's raster map tiles live: `MAP_RASTER_DIR` when set, else `data/map-rasters` under the app, as
 * `<realmId>/<layerId>/<version>/<z>/<x>/<y>.webp` plus `legend.webp`. Every path segment is checked against a
 * strict pattern before it is joined, so a request can never reach outside the folder. Server only.
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { isRasterTileCoord } from "~/lib/maps/raster-tiles";
import { RealmRasterLayerSchema } from "~/lib/maps/realm-map-settings";

const REALM_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function mapRasterDir(): string {
  return (
    process.env.MAP_RASTER_DIR ||
    path.join(/*turbopackIgnore: true*/ process.cwd(), "data", "map-rasters")
  );
}

const shape = RealmRasterLayerSchema.shape;

/** A realm's own folder under the raster root, or null for an invalid realm id. */
export function realmRasterDir(realmId: string): string | null {
  return REALM_ID.test(realmId)
    ? path.join(/*turbopackIgnore: true*/ mapRasterDir(), realmId)
    : null;
}

/** The folder holding every built version of a realm's raster layer, or null for an invalid name. */
export function rasterLayerDir(realmId: string, layerId: string): string | null {
  if (!REALM_ID.test(realmId) || !shape.id.safeParse(layerId).success) return null;
  return path.join(/*turbopackIgnore: true*/ mapRasterDir(), realmId, layerId);
}

/** The folder of one built version of a realm's raster layer, or null for an invalid name. */
export function rasterVersionDir(realmId: string, layerId: string, version: string): string | null {
  const dir = rasterLayerDir(realmId, layerId);
  return dir && shape.version.safeParse(version).success
    ? path.join(/*turbopackIgnore: true*/ dir, version)
    : null;
}

/** A tile's file in a version folder, or null when z/x/y is not a tile of the pyramid. */
export function rasterTileFile(dir: string, z: number, x: number, y: number): string | null {
  return isRasterTileCoord(z, x, y)
    ? path.join(/*turbopackIgnore: true*/ dir, String(z), String(x), `${y}.webp`)
    : null;
}

/** A flat map's tile (Plate Carrée), composed on first ask and kept in the version's `flat/` folder. */
export function flatRasterTileFile(dir: string, z: number, x: number, y: number): string | null {
  return isRasterTileCoord(z, x, y)
    ? path.join(/*turbopackIgnore: true*/ dir, "flat", String(z), String(x), `${y}.webp`)
    : null;
}

/**
 * An elevation model tile with the sea floor at sea level (the hillshade and 3D terrain read it, so the sea stays
 * flat), composed on first ask and kept in the version's `land/` (or `flat-land/`) folder.
 */
export function landDemTileFile(
  dir: string,
  z: number,
  x: number,
  y: number,
  flat: boolean
): string | null {
  return isRasterTileCoord(z, x, y)
    ? path.join(
        /*turbopackIgnore: true*/ dir,
        flat ? "flat-land" : "land",
        String(z),
        String(x),
        `${y}.webp`
      )
    : null;
}

export const RASTER_LEGEND_FILE = "legend.webp";

/** Whether a built version's folder exists. */
export const rasterVersionExists = (dir: string) =>
  stat(dir).then(
    (info) => info.isDirectory(),
    () => false
  );

/** A file's bytes, or null when it does not exist. */
export async function readRasterFile(file: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(file));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}
