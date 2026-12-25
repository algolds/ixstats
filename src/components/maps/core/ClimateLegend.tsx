"use client";

import { climateZoneColor, type DrawnClimateColors } from "~/lib/maps/climate-zones";
import { getClimateLegend } from "~/lib/maps/map-config";
import type { ClimateKey } from "~/lib/maps/realm-map-settings";

export interface ClimateLegendProps {
  /** The realm's own climate classification; null or undefined: Trewartha types. */
  climateKey?: ClimateKey | null;
  /** The colours a realm without a key draws its Trewartha zones in; a type it has not drawn keeps its preset one. */
  climateColors?: DrawnClimateColors | null;
}

/** The legend's entries: the realm's own classification when it has one, else the Trewartha types as drawn. */
function legendEntries({ climateKey, climateColors }: ClimateLegendProps) {
  if (!climateKey)
    return getClimateLegend().map((entry) => ({
      ...entry,
      color: climateZoneColor(entry.code, climateColors),
    }));
  return climateKey.zones.map((z) => ({
    code: z.code,
    label: `${z.code}: ${z.name}`,
    color: z.color,
  }));
}

/** The climate zones' colours and names, one row each (the map's layer panel and the editor's). */
export function ClimateLegendRows(props: ClimateLegendProps) {
  return (
    <div className="max-h-40 overflow-y-auto">
      {legendEntries(props).map((entry) => (
        <div key={entry.code} className="flex items-center gap-2 py-0.5">
          <span
            className="border-separator inline-block h-2.5 w-2.5 shrink-0 rounded-xs border"
            style={{ backgroundColor: entry.color }}
          />
          <span className="text-label text-footnote">{entry.label}</span>
        </div>
      ))}
    </div>
  );
}
