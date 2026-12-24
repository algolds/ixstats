/** The provinces and cities the card's State page shows over the viewer's own layer choice. */

import { applyOverlayToggle } from "./overlay-registry";

type OverlayVisibility = Record<string, boolean>;

const TERRITORY_LAYERS: readonly string[] = ["subdivisions", "cities"];

/** What the map shows: the viewer's layers, plus provinces and cities while the page has them on. */
export function withTerritory(vis: OverlayVisibility, on: boolean): OverlayVisibility {
  return on ? { ...vis, subdivisions: true, cities: true } : vis;
}

/**
 * The viewer's toggle while the page shows territory. Provinces and cities are both on screen then, so
 * toggling one turns it off, and from there the viewer's own layers show (`takesLayers`).
 */
export function toggleUnderTerritory(
  vis: OverlayVisibility,
  key: string
): { vis: OverlayVisibility; takesLayers: boolean } {
  return TERRITORY_LAYERS.includes(key)
    ? { vis: { ...vis, [key]: false }, takesLayers: true }
    : { vis: applyOverlayToggle(vis, key), takesLayers: false };
}
