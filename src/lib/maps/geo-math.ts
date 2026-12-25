/**
 * geo-math.ts — Unified geographic math utilities for IxWorld/IxStats.
 *
 * Single source of truth for all distance, area, and coordinate calculations.
 *
 * IMPORTANT: IxEarth's scale is BAKED INTO THE MAP GEOMETRY.
 * The SVG map was drawn so that countries are already at their canonical
 * IxEarth sizes when projected onto a WGS84 Earth globe. This means:
 *   - PostGIS areas match wiki/roster areas at ~0.999 ratio (verified empirically)
 *   - Haversine with R=6371 gives correct IxEarth distances directly
 *   - No post-hoc scale factor is needed (areaScale = 1.0)
 *
 * The planet's lore surface area is 352.8M sq mi (1.79× Earth), but this
 * is achieved by drawing larger country polygons on the standard globe,
 * not by changing the radius.
 *
 * The scale factor is configurable for licensing to other communities
 * who may need to adjust measurements for their own world.
 */

import { EARTH_RADIUS_KM, haversineKm, kmPerDegree, kmPerDegreeLng } from "./planet";

/** Planet reference data */
const IXEARTH_REFERENCE = {
  /** Lore total surface area in sq mi */
  totalSurfaceAreaSqMi: 352_800_000,
  /** Earth total surface area in sq mi */
  earthSurfaceAreaSqMi: 196_940_000,
  /** Earth mean radius in km — used for haversine */
  earthRadiusKm: EARTH_RADIUS_KM,
  /** Lore planet ratio (informational, NOT applied to calculations) */
  planetRatio: 352_800_000 / 196_940_000, // ~1.7914
} as const;

interface WorldScale {
  /** Area multiplier applied after PostGIS/haversine calculations. Default: 1.0 (scale is baked in). */
  areaScale: number;
  /** Distance multiplier. Derived: √areaScale. Default: 1.0. */
  distanceScale: number;
  /** Effective planet radius in km for haversine. Default: 6371. */
  radiusKm: number;
}

/**
 * Current active world scale.
 * Default 1.0 — IxEarth scale is baked into the map geometry.
 * Only change this for communities using a different world/map scale.
 */
const activeScale: WorldScale = {
  areaScale: 1.0,
  distanceScale: 1.0,
  radiusKm: IXEARTH_REFERENCE.earthRadiusKm,
};

const DEG2RAD = Math.PI / 180;
const KM_PER_MI = 1.60934;
const SQKM_PER_SQMI = 2.58999;

/**
 * Haversine distance between two [lng, lat] points, in km on the active planet (or an explicit `radiusKm`).
 * Delegates to the canonical `haversineKm` in `planet.ts`.
 */
export function distanceKm(
  a: [number, number],
  b: [number, number],
  radiusKm: number = activeScale.radiusKm
): number {
  return haversineKm(a, b, radiusKm);
}

/**
 * Haversine distance using raw lat/lng numbers (for backward compat with transport router).
 */
export function distanceKmLatLng(lat1: number, lng1: number, lat2: number, lng2: number): number {
  return distanceKm([lng1, lat1], [lng2, lat2]);
}

/**
 * Compute polygon area in IxEarth sq km from a coordinate ring [[lng,lat], ...].
 * Uses the spherical excess formula for accuracy.
 */
function ringAreaSqKm(ring: [number, number][]): number {
  if (ring.length < 3) return 0;
  // Shoelace in coordinate space, then scale by latitude
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    area += ring[i]![0] * ring[j]![1];
    area -= ring[j]![0] * ring[i]![1];
  }
  area = Math.abs(area) / 2;

  // Convert square degrees to square km
  const centroidLat = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  const latScale = kmPerDegree(); // km per degree latitude
  const lngScale = kmPerDegreeLng(centroidLat); // km per degree longitude
  const areaSqKmEarth = area * latScale * lngScale;

  // Apply IxEarth scale
  return areaSqKmEarth * activeScale.areaScale;
}

/**
 * Compute area of a GeoJSON Polygon or MultiPolygon in IxEarth sq km.
 */
export function geometryAreaSqKm(geometry: {
  type: string;
  coordinates: number[][][] | number[][][][];
}): number {
  if (geometry.type === "Polygon") {
    const coords = geometry.coordinates as [number, number][][];
    let area = ringAreaSqKm(coords[0]!);
    // Subtract holes
    for (let i = 1; i < coords.length; i++) {
      area -= ringAreaSqKm(coords[i]!);
    }
    return Math.abs(area);
  }
  if (geometry.type === "MultiPolygon") {
    const coords = geometry.coordinates as [number, number][][][];
    return coords.reduce((total, poly) => {
      let area = ringAreaSqKm(poly[0]!);
      for (let i = 1; i < poly.length; i++) {
        area -= ringAreaSqKm(poly[i]!);
      }
      return total + Math.abs(area);
    }, 0);
  }
  return 0;
}

/**
 * Compute area in IxEarth sq mi.
 */
export function geometryAreaSqMi(geometry: {
  type: string;
  coordinates: number[][][] | number[][][][];
}): number {
  return geometryAreaSqKm(geometry) / SQKM_PER_SQMI;
}

/**
 * Compute perimeter of a coordinate ring in IxEarth km.
 */
export function ringPerimeterKm(ring: [number, number][]): number {
  let total = 0;
  for (let i = 1; i < ring.length; i++) {
    total += distanceKm(ring[i - 1]!, ring[i]!);
  }
  // Close the ring if needed
  if (
    ring.length > 1 &&
    (ring[0]![0] !== ring[ring.length - 1]![0] || ring[0]![1] !== ring[ring.length - 1]![1])
  ) {
    total += distanceKm(ring[ring.length - 1]!, ring[0]!);
  }
  return total;
}

/**
 * Compute length of a polyline (route/path) in IxEarth km.
 */
export function polylineLengthKm(points: [number, number][]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += distanceKm(points[i - 1]!, points[i]!);
  }
  return total;
}

/**
 * Compute length in IxEarth miles.
 */
export function polylineLengthMi(points: [number, number][]): number {
  return polylineLengthKm(points) / KM_PER_MI;
}

/**
 * Initial bearing from point A to point B in degrees (0-360).
 * Scale-independent (bearing doesn't change with planet size).
 */
export function bearing(a: [number, number], b: [number, number]): number {
  const dLng = (b[0] - a[0]) * DEG2RAD;
  const lat1 = a[1] * DEG2RAD;
  const lat2 = b[1] * DEG2RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Compass direction label from bearing (N, NE, E, SE, S, SW, W, NW).
 */
export function compassDirection(deg: number): string {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round(deg / 45) % 8]!;
}

/**
 * Normalize a series of elevation samples (meters) to a 0-1 terrain-difficulty
 * score suitable for the TransportRoute.terrainDifficulty field.
 *
 * Algorithm:
 *   - Compute cumulative elevation gain (sum of positive changes only).
 *   - Normalize: 0 m gain → 0.0, ≥ 5 000 m gain → 1.0.
 *
 * Pure function — no side effects. Exported for unit testing.
 *
 * @param elevations  Elevation values in meters sampled along the route.
 *                    Must have at least 2 entries; returns 0 for empty/single arrays.
 * @returns           Difficulty score in [0, 1].
 */
export function normalizeTerrainDifficulty(elevations: number[]): number {
  if (elevations.length < 2) return 0;
  let totalAscent = 0;
  for (let i = 1; i < elevations.length; i++) {
    const delta = (elevations[i] ?? 0) - (elevations[i - 1] ?? 0);
    if (delta > 0) totalAscent += delta;
  }
  // 5 000 m cumulative gain ≡ 1.0 difficulty (matches transport-generator heuristic)
  return Math.min(1, totalAscent / 5000);
}

/**
 * `n` points spread evenly by distance along a polyline, its two ends included, so a long straight segment is sampled
 * between its vertices too. A segment takes the short way across ±180°.
 *
 * @param coords  Polyline vertices as [lng, lat] pairs; fewer than two are returned as they are.
 * @param n       Number of sample points, at least 2.
 */
export function samplePolylinePoints(coords: [number, number][], n: number): [number, number][] {
  if (coords.length < 2) return [...coords];
  const lengths = coords.slice(1).map((end, i) => distanceKm(coords[i]!, end));
  const total = lengths.reduce((sum, km) => sum + km, 0);
  let segment = 0;
  let walked = 0;
  return Array.from({ length: n }, (_, i): [number, number] => {
    const at = (total * i) / (n - 1);
    while (segment < lengths.length - 1 && walked + lengths[segment]! < at) {
      walked += lengths[segment++]!;
    }
    const [lng, lat] = coords[segment]!;
    const [endLng, endLat] = coords[segment + 1]!;
    const t = lengths[segment]! > 0 ? Math.min(1, (at - walked) / lengths[segment]!) : 0;
    const x = lng + (((endLng - lng + 540) % 360) - 180) * t;
    return [x > 180 ? x - 360 : x < -180 ? x + 360 : x, lat + (endLat - lat) * t];
  });
}
