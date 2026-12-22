import { NextRequest, NextResponse } from "next/server";
import { db } from "~/server/db";
import { requireAdminSession } from "~/server/shared/route-auth";
import { internalErrorResponse } from "~/server/shared/route-errors";
import { join } from "path";
import { readFile } from "fs/promises";
import { getMapGlyphsUrl } from "~/lib/base-path";

/** The one map style: its row in `map_style_overrides` and its template in src/lib/map-styles. */
const THEME = "standard";

/** The refusal for a request whose `theme` parameter is not the map style, else null. */
function refuseUnknownTheme(request: NextRequest) {
  if (new URL(request.url).searchParams.get("theme") === THEME) return null;
  return NextResponse.json({ error: "Invalid theme parameter" }, { status: 400 });
}

export async function GET(request: NextRequest) {
  try {
    const denied = await requireAdminSession();
    if (denied instanceof NextResponse) return denied;

    const refused = refuseUnknownTheme(request);
    if (refused) return refused;

    let styleJson: any;

    // 1. Check database first
    const override = await db.mapStyleOverride.findUnique({
      where: { theme: THEME },
    });

    if (override) {
      styleJson = override.styleJson;
    } else {
      // 2. Fall back to local file template
      const filePath = join(process.cwd(), "src", "lib", "map-styles", `${THEME}.json`);
      const fileContent = await readFile(filePath, "utf-8");
      styleJson = JSON.parse(fileContent);
    }

    // 3. Set glyphs URL dynamically so Maputnik can load fonts
    styleJson.glyphs = getMapGlyphsUrl();

    // 4. Update data URLs of geojson sources for Maputnik preview (one realm's data: ?realm=, Ixnay by default)
    const realm = new URL(request.url).searchParams.get("realm");
    const realmQuery = realm ? `?realm=${encodeURIComponent(realm)}` : "";
    if (styleJson.sources) {
      for (const [key, source] of Object.entries(styleJson.sources as Record<string, any>)) {
        if (source.type === "geojson") {
          source.data = `/api/maps/editor-source/${key}${realmQuery}`;
        }
      }
    }

    return NextResponse.json(styleJson, { status: 200 });
  } catch (error) {
    return internalErrorResponse("GET /api/maps/style-store", error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const denied = await requireAdminSession();
    if (denied instanceof NextResponse) return denied;

    const refused = refuseUnknownTheme(request);
    if (refused) return refused;

    const body = await request.json();

    // Clean data URLs of geojson sources before saving to DB
    if (body.sources) {
      for (const source of Object.values(body.sources as Record<string, any>)) {
        if (
          source.type === "geojson" &&
          typeof source.data === "string" &&
          source.data.startsWith("/api/maps/editor-source/")
        ) {
          source.data = { type: "FeatureCollection", features: [] };
        }
      }
    }

    // Save style to DB
    const override = await db.mapStyleOverride.upsert({
      where: { theme: THEME },
      update: { styleJson: body },
      create: { theme: THEME, styleJson: body },
    });

    return NextResponse.json({ success: true, override }, { status: 200 });
  } catch (error) {
    return internalErrorResponse("PUT /api/maps/style-store", error);
  }
}
