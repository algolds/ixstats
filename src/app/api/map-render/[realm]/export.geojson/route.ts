import { NextRequest, NextResponse } from "next/server";
import { db } from "~/server/db";
import { resolveTileRealm } from "~/server/modules/maps/tile-realm-access";
import { exportWholeRealmGeoJson } from "~/server/modules/maps/whole-map-export";

export const dynamic = "force-dynamic";

/**
 * GET /api/map-render/[realm]/export.geojson
 * Downloads a whole-map GeoJSON FeatureCollection (nations, landmass, regions, cities, places,
 * water, and map labels) for the realm.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ realm: string }> }
) {
  const { realm } = await context.params;
  const previewToken = request.nextUrl.searchParams.get("preview") ?? undefined;
  const resolved = await resolveTileRealm(db, realm, previewToken);
  if (!resolved) {
    return NextResponse.json({ error: "Realm not found" }, { status: 404 });
  }

  const exported = await exportWholeRealmGeoJson(db, resolved.realmId);
  const etag = `"whole-geojson-${resolved.realmId}-v${exported.mapVersion}"`;

  if (request.headers.get("if-none-match") === etag) {
    return new NextResponse(null, { status: 304, headers: { ETag: etag } });
  }

  return new NextResponse(JSON.stringify(exported.geojson), {
    status: 200,
    headers: {
      "Content-Type": "application/geo+json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exported.filename}"`,
      ETag: etag,
      "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
    },
  });
}
