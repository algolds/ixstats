/**
 * A synthetic world for the terrain synthesis tests and probes: two continents of concentric bands, one lake, one river
 * to the sea, one river drawn uphill across the bands and one enclosed lowland. It is defined in degrees, so it can be
 * rasterized at any width.
 */
import type { BandLimits } from "~/lib/worldgen/relief";
import type { RiverLine } from "~/lib/worldgen/terrain";

const ZONES = [
  { min: 0, max: 200 },
  { min: 200, max: 800 },
  { min: 800, max: 1800 },
  { min: 1800, max: 3500 },
];
const RADIUS = 50;
const WEST = { lng: -90, lat: 10 };
const EAST = { lng: 70, lat: -10 };
/** The lowland that no band lets drain: band 1 inside band 3, on the east continent. */
export const POND = { lng: 70, lat: 12, radius: 6 };
/** A lake: band 1 inside band 3 on the west continent, so without `lakes` it would be a basin like the pond. */
export const LAKE = { lng: -90 - 19, lat: 10, radius: 3 };

/** Longitude and latitude of the centre of pixel `i` on a grid `width` wide. */
export function centreOf(i: number, width: number): { lng: number; lat: number } {
  const y = Math.floor(i / width);
  const x = i - y * width;
  return { lng: -180 + ((x + 0.5) * 360) / width, lat: 90 - ((y + 0.5) * 180) / (width / 2) };
}

/** Degrees from `a` to `b`, longitude scaled by the latitude of `a` (continents are far from the poles). */
export function degrees(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  let dLng = Math.abs(a.lng - b.lng);
  if (dLng > 180) dLng = 360 - dLng;
  return Math.hypot(dLng * Math.cos((b.lat * Math.PI) / 180), a.lat - b.lat);
}

/** The band of a pixel: concentric rings round a continent's centre, band 4 in the middle, sea beyond the radius. */
function levelAt(p: { lng: number; lat: number }): number {
  const r = Math.min(degrees(p, WEST), degrees(p, EAST)) / RADIUS;
  if (r >= 1) return 0;
  const level = r < 0.25 ? 4 : r < 0.5 ? 3 : r < 0.75 ? 2 : 1;
  const lowland = degrees(p, POND) < POND.radius || degrees(p, LAKE) < LAKE.radius;
  return lowland ? 1 : level;
}

export function bandsAt(width: number): BandLimits {
  const zoneGrid = new Uint8Array((width * width) / 2);
  for (let i = 0; i < zoneGrid.length; i++) zoneGrid[i] = levelAt(centreOf(i, width));
  return { zoneGrid, zones: ZONES };
}

export function lakes(width: number): Uint8Array {
  const mask = new Uint8Array((width * width) / 2);
  for (let i = 0; i < mask.length; i++) {
    if (degrees(centreOf(i, width), LAKE) < LAKE.radius) mask[i] = 1;
  }
  return mask;
}

/** A river of straight segments through `[lng, lat]` points. */
function river(id: string, coordinates: Array<[number, number]>): RiverLine {
  return { id, coordinates };
}

export const RIVERS: RiverLine[] = [
  // From the west continent's high country down to its south coast.
  river("to-sea", [
    [-90, 22],
    [-90, 10],
    [-90, -10],
    [-90, -30],
    [-90, -42],
  ]),
  // Across the east continent's peaks, from one coast to the other: the climb is drawn uphill.
  river("uphill", [
    [20, -10],
    [120, -10],
  ]),
];
