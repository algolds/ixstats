import { NextResponse, type NextRequest } from "next/server";
import { db } from "~/server/db";
import { buildTile } from "~/server/modules/maps/tile-render";
import { isTileCoord, parseTileLayerKey, tileLayerKey } from "~/lib/maps/decorative-tiles";
import { parseMapVersion } from "~/lib/maps/map-version";
import { TILE_FORMAT_VERSION } from "~/lib/maps/tile-format";
import {
  PRIVATE_TILE_CACHE,
  resolveTileRealm,
  type TileRealm,
} from "~/server/modules/maps/realm-tile-access";
import { getTile } from "~/server/modules/maps/tile-cache";
import { RenderBusyError, withTileRenderSlot } from "~/server/modules/maps/render-limits";

const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";
// A slug can be renamed or given to another realm, so a slug-addressed URL names no fixed content
const SLUG_CACHE = "public, max-age=300";
// Not-found and failure answers are never stored: a cache rule on this path would otherwise keep an
// anonymous viewer's 404 for a draft realm and serve it to the staff who may see the tile
const failure = (status: number) =>
  new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } });
const notFound = () => failure(404);

/** A URL segment of digits only, else NaN (which is no coordinate or format). */
const digits = (segment: string) => (/^\d{1,9}$/.test(segment) ? Number(segment) : NaN);

/** The format segment, `f<n>` (tile-format.ts), as its number, else NaN. */
const formatNumber = (segment: string) => digits(segment.startsWith("f") ? segment.slice(1) : "");

/** The realm's current physical version (Realm.physicalVersion), read fresh: it decides whether a missing tile may be stored. */
async function currentPhysicalVersion(realmId: string): Promise<number> {
  const row = await db.realm.findUnique({
    where: { id: realmId },
    select: { physicalVersion: true },
  });
  return row?.physicalVersion ?? 0;
}

/**
 * Ixnay's and published realms' tiles at their own version are immutable when the URL names the realm by id; by
 * slug they are cached briefly. An unpublished realm's, and any answer that is not its URL's own version, are
 * never stored.
 */
function tileCacheControl(target: TileRealm, byId: boolean, cacheable: boolean): string {
  if (target.access !== "public" || !cacheable) return PRIVATE_TILE_CACHE;
  return byId ? IMMUTABLE_CACHE : SLUG_CACHE;
}

interface TileParams {
  realm: string;
  version: string;
  format: string;
  layer: string;
  z: string;
  x: string;
  y: string;
}

/**
 * One vector tile of a realm's decorative map layer (altitudes, rivers, lakes) at a physical version and tile format
 * (`f<n>`, tile-format.ts). The URL names both, so Ixnay's and published realms' tiles are immutable when it names
 * the realm by id and this build's format; an unpublished realm's are never cached, and a URL of another format gets
 * this build's tile, not stored under that URL. Tiles are rendered once per version and format and served from the
 * disk cache after that (tile-cache.ts).
 */
export async function GET(request: NextRequest, { params }: { params: Promise<TileParams> }) {
  const { realm, version, format, layer, z, x, y } = await params;
  const previewToken = request.nextUrl?.searchParams?.get("preview") ?? undefined;
  const [zn, xn, yn, physicalVersion] = [digits(z), digits(x), digits(y), parseMapVersion(version)];
  // `<layer>.flat` asks for the layer's Plate Carrée tile (flat maps)
  const key = parseTileLayerKey(layer);
  if (
    !key ||
    !isTileCoord(zn, xn, yn) ||
    physicalVersion === null ||
    Number.isNaN(formatNumber(format))
  ) {
    return notFound();
  }
  try {
    const target = await resolveTileRealm(realm, previewToken);
    if (!target) return notFound();
    const tile = await getTile(
      [target.id, physicalVersion, tileLayerKey(key.layer, key.flat), zn, xn, yn],
      {
        render: () => withTileRenderSlot(() => buildTile(db, target.id, key.layer, zn, xn, yn, key.flat)),
        currentVersion: () => currentPhysicalVersion(target.id),
      }
    );
    if (!tile) return notFound();
    const cacheable = tile.cacheable && formatNumber(format) === TILE_FORMAT_VERSION;
    const cacheControl = tileCacheControl(target, realm === target.id, cacheable);
    // Copied into an ArrayBuffer-backed view, which is what a Response body accepts
    return new NextResponse(new Uint8Array(tile.bytes), {
      headers: {
        "Content-Type": "application/x-protobuf",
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
    console.error(`[map-tiles] ${realm}/${version}/${format}/${layer}/${z}/${x}/${y} failed`, err);
    return failure(500);
  }
}
