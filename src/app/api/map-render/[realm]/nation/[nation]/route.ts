import { NextResponse, type NextRequest } from "next/server";
import { db } from "~/server/db";
import { PRIVATE_TILE_CACHE, resolveTileRealm } from "~/server/modules/maps/realm-tile-access";
import { renderNationAutoMap } from "~/server/modules/maps/map-render";

const PUBLIC_RENDER_CACHE = "public, max-age=60, stale-while-revalidate=300";

const notFound = () =>
  new NextResponse(null, { status: 404, headers: { "Cache-Control": PRIVATE_TILE_CACHE } });

/**
 * Automatic always-current locator and detail maps per nation (`/api/map-render/<realm>/nation/<nation>`).
 * Regenerated automatically when the realm's borders change (versioned via `realm.mapVersion` in ETag).
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ realm: string; nation: string }> }
) {
  const { realm, nation } = await params;
  const sp = request.nextUrl.searchParams;
  const target = await resolveTileRealm(realm, sp.get("preview"));
  if (!target) return notFound();

  const kind = sp.get("kind") === "detail" ? "detail" : "locator";
  const format = sp.get("format") === "svg" ? "svg" : "png";
  const styleId = sp.get("style") || undefined;

  const rendered = await renderNationAutoMap(db, target.id, nation, kind, { format, styleId });
  if (!rendered) return notFound();

  const cacheControl = target.access === "private" ? PRIVATE_TILE_CACHE : PUBLIC_RENDER_CACHE;
  const headers: Record<string, string> = {
    "Content-Type": rendered.contentType,
    "Cache-Control": cacheControl,
    ETag: rendered.etag,
  };
  if (sp.get("download") === "1") {
    const safeNation = nation.replace(/[^a-z0-9-_]/gi, "-");
    headers["Content-Disposition"] = `attachment; filename="${safeNation}-${kind}.${rendered.extension}"`;
  }

  if (target.access === "public" && request.headers.get("if-none-match") === rendered.etag) {
    return new NextResponse(null, { status: 304, headers });
  }

  return new NextResponse(new Uint8Array(rendered.body), { headers });
}
