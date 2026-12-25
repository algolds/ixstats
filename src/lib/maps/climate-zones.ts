/**
 * A realm's climate key in use (`settings.map.climateKey`): the label a zone is shown with, and which zone a
 * climate feature is. Client-safe.
 */
import type { GeoJsonProperties } from "geojson";
import { CLIMATE_COLORS, type IxWorldClimate } from "~/lib/worldgen/climate-system";
import { resolveClimateFromColor, trewarthaCodeOf } from "./geo-climate-codes";
import { normalizeHexColor } from "./import/colour";
import type { ClimateKey, ClimateZone } from "./realm-map-settings";

/** "Cfb: Oceanic": a zone as the pin readout and the Geography tab show it (as Ixnay's "Do: Temperate Oceanic"). */
export const climateZoneLabel = (zone: Pick<ClimateZone, "code" | "name">): string =>
  `${zone.code}: ${zone.name}`;

/** The key's zone a climate feature is: by its zone code (`properties.climateId`), else by its fill colour. */
export function climateZoneOf(
  key: ClimateKey,
  properties: Record<string, unknown> | null | undefined
): ClimateZone | null {
  const code = properties?.climateId;
  const fill = typeof properties?.fill === "string" ? normalizeHexColor(properties.fill) : null;
  return (
    key.zones.find((z) => z.code === code) ??
    key.zones.find((z) => normalizeHexColor(z.color) === fill) ??
    null
  );
}

/** "Tropical Wet (Ar)" → "Ar". */
const codeInName = (name: string | null): string | null =>
  name?.match(/\(([A-Za-z]+)\)$/)?.[1] ?? null;

/** The Trewartha code of a climate feature: through the realm's climate key, else its own id or fill colour. */
export function climateCodeOf(
  key: ClimateKey | undefined,
  properties: GeoJsonProperties
): string | null {
  if (key) {
    const zone = climateZoneOf(key, properties);
    return zone ? trewarthaCodeOf(zone.code) : null;
  }
  const id = properties?.climateId;
  const fromId = typeof id === "string" ? trewarthaCodeOf(id) : null;
  const fill = typeof properties?.fill === "string" ? properties.fill : null;
  return fromId ?? (fill ? codeInName(resolveClimateFromColor(fill)) : null);
}

/** Per Trewartha code, the colour a realm without its own climate key draws that zone in. */
export type DrawnClimateColors = Partial<Record<string, string>>;

/** The colour of Trewartha zone `code`: the one the realm's map draws it in, else the preset one. */
export const climateZoneColor = (
  code: IxWorldClimate,
  drawn: DrawnClimateColors | null | undefined
): string => drawn?.[code] ?? CLIMATE_COLORS[code];
