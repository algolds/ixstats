import { NextResponse, type NextRequest } from "next/server";
import { db } from "~/server/db";
import { PRIVATE_TILE_CACHE, resolveTileRealm } from "~/server/modules/maps/realm-tile-access";
import {
  cachedRender,
  checkMapRenderRateLimit,
  computeRenderEtag,
  matchesIfNoneMatch,
  RenderBusyError,
  renderNationAutoMap,
} from "~/server/modules/maps/map-render";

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
  try {
    const rate = checkMapRenderRateLimit(request.headers);
    if (!rate.ok) {
      return NextResponse.json(
        { error: "Too many map render requests" },
        {
          status: 429,
          headers: {
            "Retry-After": String(rate.retryAfterSec),
            "Cache-Control": "no-store",
          },
        }
      );
    }

    const { realm, nation } = await params;
    const sp = request.nextUrl.searchParams;
    const target = await resolveTileRealm(realm, sp.get("preview"));
    if (!target) return notFound();

    const kind = sp.get("kind") === "detail" ? "detail" : "locator";
    const format = sp.get("format") === "svg" ? "svg" : "png";
    const styleId = sp.get("style") || undefined;

    const cacheControl = target.access === "private" ? PRIVATE_TILE_CACHE : PUBLIC_RENDER_CACHE;
    const versionRow = await db.realm.findUnique({
      where: { id: target.id },
      select: { mapVersion: true },
    });
    const mapVersion = versionRow?.mapVersion ?? 0;
    const preEtag = computeRenderEtag(target.id, mapVersion, { nation, kind, format, styleId });

    if (target.access === "public" && matchesIfNoneMatch(request.headers.get("if-none-match"), preEtag)) {
      return new NextResponse(null, {
        status: 304,
        headers: { ETag: preEtag, "Cache-Control": cacheControl },
      });
    }

    const cacheKey = `${target.access}:nation:${preEtag}:${format}`;
    let found = true;
    const rendered = await cachedRender(cacheKey, target.access === "public", async () => {
      const out = await renderNationAutoMap(db, target.id, nation, kind, { format, styleId });
      if (!out) {
        found = false;
        throw new Error("NOT_FOUND");
      }
      return out;
    }).catch((err: unknown) => {
      if (!found || (err instanceof Error && err.message === "NOT_FOUND")) return null;
      throw err;
    });
    if (!rendered) return notFound();

    const headers: Record<string, string> = {
      "Content-Type": rendered.contentType,
      "Cache-Control": cacheControl,
      ETag: preEtag,
      ...(rendered.extension === "svg"
        ? { "Content-Security-Policy": "default-src 'none'; sandbox" }
        : {}),
    };
    if (sp.get("download") === "1") {
      const safeNation = nation.replace(/[^a-z0-9-_]/gi, "-");
      headers["Content-Disposition"] = `attachment; filename="${safeNation}-${kind}.${rendered.extension}"`;
    }

    return new NextResponse(new Uint8Array(rendered.body), { headers });
  } catch (err) {
    if (err instanceof RenderBusyError) {
      return NextResponse.json(
        { error: "Map renderer is busy, retry shortly" },
        { status: 503, headers: { "Retry-After": String(err.retryAfterSec), "Cache-Control": "no-store" } }
      );
    }
    console.error("[map-render] nation render failed:", err);
    return NextResponse.json(
      { error: "Failed to render nation map" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
