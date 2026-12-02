import { NextRequest, NextResponse } from "next/server";
import { db } from "~/server/db";
import { PRIVATE_TILE_CACHE, resolveTileRealm } from "~/server/modules/maps/realm-tile-access";
import {
  checkMapRenderRateLimit,
  matchesIfNoneMatch,
  RenderBusyError,
} from "~/server/modules/maps/map-render";
import { exportWholeRealmGeoJson } from "~/server/modules/maps/whole-map-export";

export const dynamic = "force-dynamic";

/**
 * GET /api/map-render/[realm]/export.geojson
 * Downloads a whole-map GeoJSON FeatureCollection (nations, landmass, regions, cities, places,
 * water, routes, and map labels) for the realm.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ realm: string }> }
) {
  try {
    const rate = checkMapRenderRateLimit(request.headers);
    if (!rate.ok) {
      return NextResponse.json(
        { error: "Too many map export requests" },
        {
          status: 429,
          headers: {
            "Retry-After": String(rate.retryAfterSec),
            "Cache-Control": "no-store",
          },
        }
      );
    }

    const { realm } = await context.params;
    const previewToken = request.nextUrl.searchParams.get("preview") ?? undefined;
    const resolved = await resolveTileRealm(realm, previewToken);
    if (!resolved) {
      return NextResponse.json(
        { error: "Realm not found" },
        { status: 404, headers: { "Cache-Control": PRIVATE_TILE_CACHE } }
      );
    }

    const cacheControl =
      resolved.access === "private"
        ? PRIVATE_TILE_CACHE
        : "public, max-age=60, stale-while-revalidate=300";

    const versionRow = await db.realm.findUnique({
      where: { id: resolved.id },
      select: { mapVersion: true },
    });
    const etag = `"whole-geojson-${resolved.id}-v${versionRow?.mapVersion ?? 0}"`;
    if (
      resolved.access === "public" &&
      matchesIfNoneMatch(request.headers.get("if-none-match"), etag)
    ) {
      return new NextResponse(null, {
        status: 304,
        headers: { ETag: etag, "Cache-Control": cacheControl },
      });
    }

    const exported = await exportWholeRealmGeoJson(db, resolved.id);
    const finalEtag = `"whole-geojson-${resolved.id}-v${exported.mapVersion}"`;

    return new NextResponse(JSON.stringify(exported.geojson), {
      status: 200,
      headers: {
        "Content-Type": "application/geo+json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${exported.filename}"`,
        ETag: finalEtag,
        "Cache-Control": cacheControl,
      },
    });
  } catch (err) {
    if (err instanceof RenderBusyError) {
      return NextResponse.json(
        { error: "Map renderer is busy, retry shortly" },
        { status: 503, headers: { "Retry-After": String(err.retryAfterSec), "Cache-Control": "no-store" } }
      );
    }
    console.error("[map-render] export.geojson failed:", err);
    return NextResponse.json(
      { error: "Failed to export GeoJSON" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
