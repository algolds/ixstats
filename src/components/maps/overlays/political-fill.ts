import type { ExpressionSpecification, Map as MapLibreMap } from "maplibre-gl";
import type { ColorStops } from "~/lib/maps/choropleth-scales";
import { matchExpression } from "~/lib/maps/match-expression";

export const POLITICAL_LAYER_ID = "fill-political";
const ORIGINAL_FILL_COLOR: ExpressionSpecification = ["coalesce", ["get", "_fillColor"], "#e8e5da"];

const savedBaseFill = new WeakMap<MapLibreMap, ExpressionSpecification | string>();
const overlayFillActive = new WeakSet<MapLibreMap>();

/** Updates the base political fill expression; defers painting if a choropleth/risk overlay currently owns the fill. */
export function applyPoliticalBaseFill(
  map: MapLibreMap,
  fill: ExpressionSpecification | string
): void {
  savedBaseFill.set(map, fill);
  if (!overlayFillActive.has(map) && map.getLayer(POLITICAL_LAYER_ID)) {
    map.setPaintProperty(POLITICAL_LAYER_ID, "fill-color", fill);
  }
}

const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);

/** Colour for `value` on a ramp of ascending `[position, "#rrggbb"]` stops (clamped at both ends). */
export function interpolateColor(value: number, stops: ColorStops): string {
  const first = stops[0]!;
  const last = stops[stops.length - 1]!;
  if (value == null || isNaN(value) || value <= first[0]) return first[1];
  if (value >= last[0]) return last[1];

  const i = stops.findIndex((_, k) => value <= stops[k + 1]![0]);
  const [t0, c0] = stops[i]!;
  const [t1, c1] = stops[i + 1]!;
  const t = (value - t0) / (t1 - t0);
  const hex = [0, 1, 2]
    .map((ch) =>
      Math.round(channel(c0, ch) * (1 - t) + channel(c1, ch) * t)
        .toString(16)
        .padStart(2, "0")
    )
    .join("");
  return `#${hex}`;
}

/**
 * Recolour the existing political fill per country (a `match` on `_countryId`) instead of adding
 * a separate fill layer, which bands and misaligns. Returns false when there is nothing to colour.
 */
export function colorPoliticalFill(map: MapLibreMap, colors: [id: string, color: string][]) {
  if (colors.length === 0) return false;
  if (!overlayFillActive.has(map) && !savedBaseFill.has(map) && map.getLayer(POLITICAL_LAYER_ID)) {
    const current = map.getPaintProperty(POLITICAL_LAYER_ID, "fill-color") as
      ExpressionSpecification | string | undefined;
    if (current) savedBaseFill.set(map, current);
  }
  overlayFillActive.add(map);
  map.setPaintProperty(
    POLITICAL_LAYER_ID,
    "fill-color",
    matchExpression(["get", "_countryId"], colors, "#e8e5da")
  );
  return true;
}

export function restorePoliticalFill(map: MapLibreMap) {
  overlayFillActive.delete(map);
  if (!map.getLayer(POLITICAL_LAYER_ID)) return;
  const restore = savedBaseFill.get(map) ?? ORIGINAL_FILL_COLOR;
  map.setPaintProperty(POLITICAL_LAYER_ID, "fill-color", restore);
}
