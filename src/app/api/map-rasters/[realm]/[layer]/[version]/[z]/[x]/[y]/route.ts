import type { NextRequest } from "next/server";
import { DEM_LAYER_ID } from "~/lib/maps/dem";
import { RELIEF_LAYER_ID, RELIEF_MAX_ZOOM } from "~/lib/maps/raster-tiles";
import {
  flatRasterTileFile,
  landDemTileFile,
  rasterTileFile,
} from "~/server/modules/maps/realm-rasters.storage";
import {
  composeFlatRasterTile,
  composeLandDemTile,
  serveRealmRaster,
  tileCoord,
} from "~/server/modules/maps/realm-rasters.serve";

/**
 * One raster tile (256 px WebP) of a realm's map art layer, by version. The relief layer is built without its fully
 * transparent tiles, so a tile of it that is not there is a transparent one, not a 404 (up to its zoom, z5: above
 * that no tile exists). `?projection=flat` asks for the Plate Carrée tile (flat maps), composed from the Mercator
 * ones on first ask. The elevation model builds its flat tiles with the Mercator ones (realm-dem.ts); its `?land=1`
 * tiles (sea floor at sea level, for the hillshade and 3D terrain) are composed on first ask and kept.
 */
// ponytail: DEM versions built before dem-2 have no flat tiles and still compose them; drop the `dem` flag of
// composeFlatRasterTile once every realm's DEM is rebuilt
export async function GET(
  request: NextRequest,
  {
    params,
  }: {
    params: Promise<{
      realm: string;
      layer: string;
      version: string;
      z: string;
      x: string;
      y: string;
    }>;
  }
) {
  const { z, x, y, ...ref } = await params;
  const previewToken = request.nextUrl?.searchParams?.get("preview") ?? undefined;
  const [zn, xn, yn] = [tileCoord(z), tileCoord(x), tileCoord(y)];
  const flat = request.nextUrl.searchParams.get("projection") === "flat";
  if (ref.layer === DEM_LAYER_ID && request.nextUrl.searchParams.get("land") === "1") {
    return serveRealmRaster(ref, (dir) => landDemTileFile(dir, zn, xn, yn, flat), {
      compose: (dir) => composeLandDemTile(dir, zn, xn, yn, flat),
      previewToken,
    });
  }
  if (flat) {
    return serveRealmRaster(ref, (dir) => flatRasterTileFile(dir, zn, xn, yn), {
      compose: (dir) => composeFlatRasterTile(dir, zn, xn, yn, ref.layer === DEM_LAYER_ID),
      previewToken,
    });
  }
  return serveRealmRaster(
    ref,
    (dir) => rasterTileFile(dir, tileCoord(z), tileCoord(x), tileCoord(y)),
    {
      transparentWhenMissing: ref.layer === RELIEF_LAYER_ID && tileCoord(z) <= RELIEF_MAX_ZOOM,
      previewToken,
    }
  );
}
