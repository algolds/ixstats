/** The largest map version: `Realm.mapVersion` is a 32-bit integer, and from a realm's first edit on it is the epoch
 * second (ten digits), never below it (`invalidateRealmMap`). */
export const MAX_MAP_VERSION = 2_147_483_647;

/** A map version from a URL segment (digits only, up to `MAX_MAP_VERSION`), else null. */
export function parseMapVersion(segment: string): number | null {
  if (!/^\d{1,10}$/.test(segment)) return null;
  const version = Number(segment);
  return version <= MAX_MAP_VERSION ? version : null;
}

/** Layers drawn from the physical map; they keep their URLs across political edits (Realm.physicalVersion). */
export const PHYSICAL_LAYERS: ReadonlySet<string> = new Set([
  "background",
  "icecaps",
  "altitudes",
  "climate",
  "biomes",
  "rivers",
  "lakes",
]);

/** The counter a layer's URLs carry: physical layers follow `physicalVersion`, everything else `version`. */
export const layerVersion = (layer: string, v: { version: number; physicalVersion: number }) =>
  PHYSICAL_LAYERS.has(layer) ? v.physicalVersion : v.version;
