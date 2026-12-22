/** The stored edits to the built-in map style (`map_style_overrides`, one row). */
import type { PrismaClient } from "@prisma/client";
import { styleEditsSchema, type StyleEdits } from "~/lib/map-styles/style-edits";

export const MAP_STYLE_THEME = "standard";

/** No row, or a whole style as the editor stored it before December 2026, reads as no edits. */
export async function readStyleEdits(
  db: Pick<PrismaClient, "mapStyleOverride">
): Promise<StyleEdits> {
  const row = await db.mapStyleOverride.findUnique({ where: { theme: MAP_STYLE_THEME } });
  const stored = styleEditsSchema.safeParse(row?.styleJson);
  return stored.success ? stored.data : { layers: {} };
}
