import { NextRequest, NextResponse } from "next/server";
import { validateStyleMin, type StyleSpecification } from "@maplibre/maplibre-gl-style-spec";
import { db } from "~/server/db";
import { requireAdminSession } from "~/server/shared/route-auth";
import { internalErrorResponse } from "~/server/shared/route-errors";
import { MAP_STYLE_THEME, readStyleEdits } from "~/server/modules/maps/map-style-edits";
import { getMapGlyphsUrl } from "~/lib/base-path";
import { getMapStyle } from "~/lib/map-styles/registry";
import {
  applyStyleEdits,
  diffStyle,
  editableStyleSchema,
  type EditableStyle,
} from "~/lib/map-styles/style-edits";
import { MAP_SYMBOL_FONTS } from "~/lib/maps/map-config";

const builtInStyle = () => getMapStyle(getMapGlyphsUrl(), MAP_SYMBOL_FONTS);

/** MapLibre's complaints about a style (none for a valid one). */
const styleProblems = (style: EditableStyle) =>
  validateStyleMin(style as object as StyleSpecification).map(({ message }) => message);

/** The style the editor opens: the built-in one with the stored edits, on one realm's data (?realm=, Ixnay by default). */
export async function GET(request: NextRequest) {
  try {
    const denied = await requireAdminSession();
    if (denied instanceof NextResponse) return denied;

    const style = applyStyleEdits(builtInStyle(), await readStyleEdits(db));
    const realm = new URL(request.url).searchParams.get("realm");
    const realmQuery = realm ? `?realm=${encodeURIComponent(realm)}` : "";
    const sources = Object.fromEntries(
      Object.entries(style.sources as Record<string, { type: string }>).map(([key, source]) => [
        key,
        source.type === "geojson"
          ? { ...source, data: `/api/maps/editor-source/${key}${realmQuery}` }
          : source,
      ])
    );
    return NextResponse.json({ ...style, sources });
  } catch (error) {
    return internalErrorResponse("GET /api/maps/style-store", error);
  }
}

/** Stores what the sent style changes in the built-in layers; a style MapLibre would refuse is not stored. */
export async function PUT(request: NextRequest) {
  try {
    const denied = await requireAdminSession();
    if (denied instanceof NextResponse) return denied;

    const sent = editableStyleSchema.safeParse(await request.json().catch(() => null));
    if (!sent.success) {
      return NextResponse.json({ error: "That is not a map style" }, { status: 400 });
    }
    const base = builtInStyle();
    const edits = diffStyle(base, sent.data);
    const problems = styleProblems(applyStyleEdits(base, edits));
    if (problems.length > 0) {
      return NextResponse.json({ error: problems.slice(0, 5).join("; ") }, { status: 400 });
    }

    await db.mapStyleOverride.upsert({
      where: { theme: MAP_STYLE_THEME },
      update: { styleJson: edits },
      create: { theme: MAP_STYLE_THEME, styleJson: edits },
    });
    return NextResponse.json({ changedLayers: Object.keys(edits.layers).length });
  } catch (error) {
    return internalErrorResponse("PUT /api/maps/style-store", error);
  }
}

/** Puts every map back on the built-in style. */
export async function DELETE() {
  try {
    const denied = await requireAdminSession();
    if (denied instanceof NextResponse) return denied;

    await db.mapStyleOverride.deleteMany({ where: { theme: MAP_STYLE_THEME } });
    return NextResponse.json({ changedLayers: 0 });
  } catch (error) {
    return internalErrorResponse("DELETE /api/maps/style-store", error);
  }
}
