import type { Feature, FeatureCollection, Position } from "geojson";
import { boundsOfPoints } from "./bounds-of-points";

export interface TerritoryPlace {
  id: string;
  name: string;
  lng: number;
  lat: number;
  population: number | null;
  isCapital: boolean;
}

/** A city's point, or every corner of a province's outline. */
function pointsOf({ geometry }: Feature): Position[] {
  switch (geometry.type) {
    case "Point":
      return [geometry.coordinates];
    case "Polygon":
      return geometry.coordinates.flat();
    case "MultiPolygon":
      return geometry.coordinates.flat(2);
    default:
      return [];
  }
}

function toPlaces(all: FeatureCollection, countryId: string): TerritoryPlace[] {
  return all.features.flatMap((feature) => {
    const { properties } = feature;
    if (properties?.countryId !== countryId) return [];
    const box = boundsOfPoints(pointsOf(feature).map(([lng, lat]) => [lng!, lat!]));
    if (!box) return [];
    const [[west, south], [east, north]] = box;
    return {
      id: properties.id,
      name: properties.name,
      lng: (west + east) / 2,
      lat: (south + north) / 2,
      population: properties.population ?? null,
      isCapital: properties.isCapital === true,
    };
  });
}

/** One nation's provinces, by name, and cities, capital first, then the largest, from the map's own features. */
export function nationTerritory(
  features: { cities: FeatureCollection; subdivisions: FeatureCollection } | undefined,
  countryId: string
): { provinces: TerritoryPlace[]; cities: TerritoryPlace[] } {
  if (!features) return { provinces: [], cities: [] };
  return {
    provinces: toPlaces(features.subdivisions, countryId).sort((a, b) =>
      a.name.localeCompare(b.name)
    ),
    cities: toPlaces(features.cities, countryId).sort(
      (a, b) =>
        Number(b.isCapital) - Number(a.isCapital) || (b.population ?? -1) - (a.population ?? -1)
    ),
  };
}
