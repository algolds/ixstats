import { NextResponse } from "next/server";
import { db } from "~/server/db";
import { readStyleEdits } from "~/server/modules/maps/map-style-edits";
import { internalErrorResponse } from "~/server/shared/route-errors";

export const dynamic = "force-dynamic";

/** The admin's edits to the map style, for every map (public). */
export async function GET() {
  try {
    return NextResponse.json(await readStyleEdits(db), {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  } catch (error) {
    return internalErrorResponse("GET /api/maps/style", error);
  }
}
