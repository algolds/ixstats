import { NextResponse, type NextRequest } from "next/server";
import { db } from "~/server/db";
import {
  EXPORT_DPIS,
  EXPORT_FORMATS,
  EXPORT_TEMPLATES,
  type ExportDpi,
  type ExportFormat,
  type ExportTemplateId,
} from "~/lib/maps/export-templates";
import { PRIVATE_TILE_CACHE, resolveTileRealm } from "~/server/modules/maps/realm-tile-access";
import {
  cachedRender,
  checkMapRenderRateLimit,
  computeRenderEtag,
  matchesIfNoneMatch,
  MAX_RENDER_TEXT_CHARS,
  RenderBusyError,
  renderRealmMap,
} from "~/server/modules/maps/map-render";

const PUBLIC_RENDER_CACHE = "public, max-age=60, stale-while-revalidate=300";

const notFound = () =>
  new NextResponse(null, { status: 404, headers: { "Cache-Control": PRIVATE_TILE_CACHE } });

function parseBool(raw: string | null): boolean | undefined {
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  return undefined;
}

function parseBBox(raw: string | null): [number, number, number, number] | null {
  if (!raw) return null;
  const nums = raw.split(",").map((s) => Number(s.trim()));
  if (nums.length !== 4 || nums.some((n) => !Number.isFinite(n))) return null;
  const [w, s, e, n] = nums as [number, number, number, number];
  if (w >= e || s >= n || w < -180 || e > 180 || s < -90 || n > 90) return null;
  return [w, s, e, n];
}

function parseTemplate(raw: string | null): ExportTemplateId {
  return (EXPORT_TEMPLATES as readonly string[]).includes(raw ?? "")
    ? (raw as ExportTemplateId)
    : "poster";
}

function parseFormat(raw: string | null): ExportFormat {
  return (EXPORT_FORMATS as readonly string[]).includes(raw ?? "")
    ? (raw as ExportFormat)
    : "png";
}

function parseDpi(raw: string | null): ExportDpi {
  const n = Number(raw);
  return (EXPORT_DPIS as readonly number[]).includes(n) ? (n as ExportDpi) : 150;
}

/**
 * Permanent always-current render URL for a realm map (`/api/map-render/<realm>`).
 * Supports saved styles, print templates (poster, wiki-banner, atlas-page), area bbox,
 * PNG/SVG/PDF formats, DPI, and cartographic toggles. Usable directly on classic ixwiki.com.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ realm: string }> }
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

    const { realm } = await params;
    const sp = request.nextUrl.searchParams;
    const target = await resolveTileRealm(realm, sp.get("preview"));
    if (!target) return notFound();

    const template = parseTemplate(sp.get("template"));
    const format = parseFormat(sp.get("format"));
    const dpi = parseDpi(sp.get("dpi"));
    const styleId = sp.get("style") || undefined;
    const bbox = parseBBox(sp.get("bbox") ?? sp.get("area"));

    const renderOptions = {
      template,
      format,
      dpi,
      styleId,
      bbox,
      title: sp.get("title")?.slice(0, MAX_RENDER_TEXT_CHARS) || undefined,
      subtitle: sp.get("subtitle")?.slice(0, MAX_RENDER_TEXT_CHARS) || undefined,
      attribution: sp.has("attribution") ? (sp.get("attribution")?.slice(0, MAX_RENDER_TEXT_CHARS) ?? null) : undefined,
      showTitle: parseBool(sp.get("showTitle")),
      showLegend: parseBool(sp.get("legend")),
      showScaleBar: parseBool(sp.get("scale")),
      showCompass: parseBool(sp.get("compass")),
      showInset: parseBool(sp.get("inset")),
    };

    const cacheControl = target.access === "private" ? PRIVATE_TILE_CACHE : PUBLIC_RENDER_CACHE;
    const versionRow = await db.realm.findUnique({
      where: { id: target.id },
      select: { mapVersion: true },
    });
    const mapVersion = versionRow?.mapVersion ?? 0;
    const preEtag = computeRenderEtag(target.id, mapVersion, { renderOptions });

    if (target.access === "public" && matchesIfNoneMatch(request.headers.get("if-none-match"), preEtag)) {
      return new NextResponse(null, {
        status: 304,
        headers: { ETag: preEtag, "Cache-Control": cacheControl },
      });
    }

    const cacheKey = `${target.access}:${preEtag}:${format}`;
    const rendered = await cachedRender(cacheKey, target.access === "public", () =>
      renderRealmMap(db, target.id, renderOptions)
    );

    const headers: Record<string, string> = {
      "Content-Type": rendered.contentType,
      "Cache-Control": cacheControl,
      ETag: preEtag,
      ...(rendered.extension === "svg"
        ? { "Content-Security-Policy": "default-src 'none'; sandbox" }
        : {}),
    };
    if (parseBool(sp.get("download"))) {
      const safeSlug = realm.replace(/[^a-z0-9-_]/gi, "-");
      headers["Content-Disposition"] = `attachment; filename="${safeSlug}-${template}.${rendered.extension}"`;
    }

    return new NextResponse(new Uint8Array(rendered.body), { headers });
  } catch (err) {
    if (err instanceof RenderBusyError) {
      return NextResponse.json(
        { error: "Map renderer is busy, retry shortly" },
        { status: 503, headers: { "Retry-After": String(err.retryAfterSec), "Cache-Control": "no-store" } }
      );
    }
    console.error("[map-render] realm render failed:", err);
    return NextResponse.json(
      { error: "Failed to render map" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
