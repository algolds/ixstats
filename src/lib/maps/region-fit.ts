/**
 * Keeping a nation's regions consistent with its outline (pure, turf):
 * - fitRegionsToOutline: after the outline changes, regions are clipped to it and ground the nation gained goes to
 *   the nearest region;
 * - carveRegion: a newly drawn region takes its ground from the regions it overlaps.
 * Both return only the regions that changed.
 */
import { area } from "@turf/area";
import { centroid } from "@turf/centroid";
import { difference } from "@turf/difference";
import { featureCollection, feature as toFeature } from "@turf/helpers";
import { intersect } from "@turf/intersect";
import { union } from "@turf/union";
import type { MultiPolygon, Polygon } from "geojson";

type Area = Polygon | MultiPolygon;

export interface RegionShape {
  id: string;
  geometry: Area;
}

export interface RegionChange {
  id: string;
  /** null: nothing of the region is left */
  geometry: Area | null;
}

/** Changes smaller than this (km²) are rounding, not a change worth writing. */
const NOISE_KM2 = 0.01;

const km2 = (g: Area | null | undefined) => (g ? area(toFeature(g)) / 1_000_000 : 0);
const clip = (a: Area, b: Area) => intersect(featureCollection([toFeature(a), toFeature(b)]))?.geometry ?? null;
const minus = (a: Area, b: Area) => difference(featureCollection([toFeature(a), toFeature(b)]))?.geometry ?? null;
const merge = (a: Area, b: Area) => union(featureCollection([toFeature(a), toFeature(b)]))?.geometry ?? a;

const pieces = (g: Area): Polygon[] =>
  g.type === "Polygon" ? [g] : g.coordinates.map((coordinates) => ({ type: "Polygon", coordinates }));

const centre = (g: Area) => centroid(toFeature(g)).geometry.coordinates as [number, number];

/** The region whose centre is nearest the piece's centre (planar degrees: only the order matters). */
function nearest(piece: Polygon, regions: readonly { id: string; geometry: Area | null }[]) {
  const [x, y] = centre(piece);
  let best: string | null = null;
  let bestD = Infinity;
  for (const r of regions) {
    if (!r.geometry) continue;
    const [rx, ry] = centre(r.geometry);
    const d = (rx - x) ** 2 + (ry - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = r.id;
    }
  }
  return best;
}

export function fitRegionsToOutline(regions: readonly RegionShape[], outline: Area): RegionChange[] {
  const fitted = regions.map((r) => ({ id: r.id, before: r.geometry, geometry: clip(r.geometry, outline) }));
  const covered = fitted.reduce<Area | null>((acc, r) => (r.geometry ? (acc ? merge(acc, r.geometry) : r.geometry) : acc), null);
  const gained = covered ? minus(outline, covered) : null;
  if (gained && fitted.some((r) => r.geometry)) {
    for (const piece of pieces(gained)) {
      if (km2(piece) <= NOISE_KM2) continue;
      const target = fitted.find((r) => r.id === nearest(piece, fitted));
      if (target?.geometry) target.geometry = merge(target.geometry, piece);
    }
  }
  return fitted
    .filter((r) => !r.geometry || Math.abs(km2(r.geometry) - km2(r.before)) > NOISE_KM2)
    .map(({ id, geometry }) => ({ id, geometry }));
}

export function carveRegion(newRegion: Area, existing: readonly RegionShape[]): RegionChange[] {
  return existing.flatMap((r) => {
    if (km2(clip(r.geometry, newRegion)) <= NOISE_KM2) return [];
    return [{ id: r.id, geometry: minus(r.geometry, newRegion) }];
  });
}
