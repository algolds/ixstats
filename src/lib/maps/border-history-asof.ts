/**
 * mergeBordersAsOf — pure "as-of" merge for political border history.
 *
 * A feature the change log edited after `asOf` had the outline that edit replaced (`replacedLater`, by feature id).
 * Otherwise the country's latest BorderHistory snapshot with `changedAt <= asOf` is used, and without one the
 * current geometry is preserved. Features are the loader's: `_id` and `_countryId` in their properties.
 *
 * Read-only. Returns a new array; never mutates inputs.
 */
import type { Feature, Geometry } from "geojson";

interface BorderHistoryRow {
  countryId: string;
  geometry: unknown;
  changedAt: Date;
}

export function mergeBordersAsOf(
  currentFeatures: Feature[],
  history: BorderHistoryRow[],
  asOf: Date,
  replacedLater: ReadonlyMap<string, unknown> = new Map()
): Feature[] {
  const asOfMs = asOf.getTime();

  const latestByCountry = new Map<string, BorderHistoryRow>();
  for (const row of history) {
    if (row.changedAt.getTime() > asOfMs) continue;
    const existing = latestByCountry.get(row.countryId);
    if (!existing || row.changedAt.getTime() > existing.changedAt.getTime()) {
      latestByCountry.set(row.countryId, row);
    }
  }

  return currentFeatures.map((feature) => {
    const geometry =
      replacedLater.get(String(feature.properties?._id)) ??
      latestByCountry.get(String(feature.properties?._countryId))?.geometry;
    return geometry ? { ...feature, geometry: geometry as Geometry } : feature;
  });
}
