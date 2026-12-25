/**
 * Land mask: a realm's own map as an equirectangular raster the generator fits a world around, and whether a
 * point is inside one of its drawn shapes.
 *
 * Pure (no DOM, no node APIs) so the World tab's worker can rasterise the realm's layers itself.
 * Row 0 is 90°N, column 0 is 180°W; a pixel's value is that of its centre, except that `markPolygons` also marks as
 * land a pixel that only holds part of a shape.
 */

import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import { ELEVATION_ZONES, getZoneByColor, isLandBand } from "~/lib/maps/elevation-config";

export type LandMask = {
  width: number;
  height: number;
  /** 1 = land (background or political layer), row-major */
  land: Uint8Array;
  /** Highest altitude band (0-8) covering each pixel; present only when the map has altitude bands */
  zone?: Uint8Array;
};

/** A realm's layers as stored: features may lack a geometry. */
export type LayerFeatures = FeatureCollection<Geometry | null>;

export type LandMaskLayers = {
  background?: LayerFeatures;
  political?: LayerFeatures;
  altitudes?: LayerFeatures;
};

type Ring = Position[];
type UnwrappedRing = { xs: number[]; ys: number[] };
/** Fills pixels [x0, x1) of a row. */
type SpanFill = (rowStart: number, x0: number, x1: number) => void;

const HIGHEST_ZONE = ELEVATION_ZONES.length - 1;

/** Land and altitude band at a point; longitudes outside ±180 wrap, latitudes clamp. */
export function sampleLandMask(
  mask: LandMask,
  lng: number,
  lat: number
): { land: boolean; zone?: number } {
  const at = pixelAt(mask, lng, lat);
  const land = mask.land[at] === 1;
  return mask.zone ? { land, zone: mask.zone[at]! } : { land };
}

function pixelAt({ width, height }: LandMask, lng: number, lat: number): number {
  const wrapped = lng < -180 || lng > 180 ? ((((lng + 180) % 360) + 360) % 360) - 180 : lng;
  const x = clampIndex(Math.floor(((wrapped + 180) / 360) * width), width);
  const y = clampIndex(Math.floor(((90 - lat) / 180) * height), height);
  return y * width + x;
}

/** Under this area (deg², about 120 cm²) a ring is a line or a point. */
const NO_AREA = 1e-12;

/**
 * A ring's size in square degrees, narrowed by its latitude: the triangles from its first point, added unsigned, so
 * that the lobes of a figure eight don't cancel. More than a concave ring's area, but enough to rank a shape's parts,
 * and nothing only for a ring that encloses nothing.
 */
function ringArea({ xs, ys }: UnwrappedRing): number {
  let twice = 0;
  let latitudes = 0;
  // Measured from the first point, so that a line's rounding errors stay far under NO_AREA
  for (let i = 0; i < xs.length - 1; i++) {
    twice += Math.abs(
      (xs[i]! - xs[0]!) * (ys[i + 1]! - ys[0]!) - (xs[i + 1]! - xs[0]!) * (ys[i]! - ys[0]!)
    );
    latitudes += ys[i]!;
  }
  return (twice / 2) * Math.abs(Math.cos((latitudes / (xs.length - 1)) * (Math.PI / 180)));
}

/** One point of each polygon that has land: its outer ring is one the fill takes, with an area inside it. */
export function filledPolygons(
  geometry: Geometry | null | undefined
): { point: Position; area: number }[] {
  return polygonsOf(geometry).flatMap(([outer]) => {
    const ring = outer && unwrap(outer);
    const area = ring ? ringArea(ring) : 0;
    return area > NO_AREA ? [{ point: outer![0]!, area }] : [];
  });
}

/** Every point of each polygon's outer ring. */
export const outlinePoints = (geometry: Geometry | null | undefined): Position[] =>
  polygonsOf(geometry).flatMap(([outer]) => outer?.filter(isPosition) ?? []);

/**
 * Marks as land the pixel under one point of each polygon: a shape that covers no pixel centre would otherwise be
 * missing from the mask, however it is sampled.
 */
export function markPolygons(mask: LandMask, { features }: LayerFeatures): void {
  for (const { geometry } of features) {
    for (const { point } of filledPolygons(geometry)) {
      mask.land[pixelAt(mask, point[0]!, point[1]!)] = 1;
    }
  }
}

/**
 * Rasterise the realm's layers: land is the union of the background and political polygons (holes
 * respected), zone the highest altitude band covering each pixel.
 */
export function rasterizeLandMask(layers: LandMaskLayers, width = 1024): LandMask {
  const w = Math.max(2, Math.round(width));
  const h = Math.max(1, Math.round(w / 2));
  const land = new Uint8Array(w * h);
  const rasterizer = new ScanlineFiller(w, h);

  const fillLand: SpanFill = (row, x0, x1) => land.fill(1, row + x0, row + x1);
  for (const collection of [layers.background, layers.political]) {
    for (const feature of collection?.features ?? []) {
      rasterizer.fillGeometry(feature.geometry, fillLand);
    }
  }

  const mask: LandMask = { width: w, height: h, land };
  const zone = rasterizeZones(layers.altitudes, rasterizer, w * h);
  if (zone) mask.zone = zone;
  return mask;
}

/** Just inside a pole. */
const POLE = 90 - 1e-9;

/**
 * Whether the point is inside a Polygon or MultiPolygon as the mask would fill it: edges the short way round the
 * globe, holes cut out, rings round a pole closed over it. False for any other geometry.
 */
export function geometryContains(
  geometry: Geometry | null | undefined,
  lng: number,
  lat: number
): boolean {
  // A ring round a pole is closed along it, and no edge lies above a pin on the North Pole itself
  const y = Math.max(-POLE, Math.min(POLE, lat));
  return polygonsOf(geometry).some((polygon) => {
    let inside = false;
    for (const ring of unwrapPolygon(polygon)) {
      for (const shift of [-360, 0, 360]) {
        if (oddCrossingsWest(ring, lng + shift, y)) inside = !inside;
      }
    }
    return inside;
  });
}

/** Even-odd test of one continuous ring: its edges crossing the point's latitude at or west of the point. */
function oddCrossingsWest({ xs, ys }: UnwrappedRing, x: number, y: number): boolean {
  let odd = false;
  for (let i = 0; i < xs.length - 1; i++) {
    const y0 = ys[i]!;
    const y1 = ys[i + 1]!;
    if (y0 <= y === y1 <= y) continue;
    if (xs[i]! + ((y - y0) * (xs[i + 1]! - xs[i]!)) / (y1 - y0) <= x) odd = !odd;
  }
  return odd;
}

/** Value of `rasterizeValues` at a pixel no feature covers. */
export const NO_VALUE = 255;

/**
 * Paint each feature's value (0-254, from `valueOf`; null skips it) over the pixels its polygon covers on the same
 * grid as `rasterizeLandMask` (`width` by `width / 2`). Later features paint over earlier ones.
 */
export function rasterizeValues(
  features: LayerFeatures | undefined,
  width: number,
  valueOf: (feature: Feature<Geometry | null>) => number | null
): Uint8Array {
  const w = Math.max(2, Math.round(width));
  const h = Math.max(1, Math.round(w / 2));
  const grid = new Uint8Array(w * h).fill(NO_VALUE);
  const rasterizer = new ScanlineFiller(w, h);
  for (const feature of features?.features ?? []) {
    const value = valueOf(feature);
    if (value === null) continue;
    rasterizer.fillGeometry(feature.geometry, (row, x0, x1) =>
      grid.fill(value, row + x0, row + x1)
    );
  }
  return grid;
}

function rasterizeZones(
  altitudes: LayerFeatures | undefined,
  rasterizer: ScanlineFiller,
  size: number
): Uint8Array | undefined {
  let zone: Uint8Array | undefined;
  for (const feature of altitudes?.features ?? []) {
    const band = bandZone(feature);
    if (band === null) continue;
    zone ??= new Uint8Array(size);
    const grid = zone;
    rasterizer.fillGeometry(feature.geometry, (row, x0, x1) => {
      for (let x = row + x0; x < row + x1; x++) if (grid[x]! < band) grid[x] = band;
    });
  }
  return zone;
}

/** Altitude band 0-8 of a feature: generated worlds (`zone_N`), Ixnay's subgroups, or its band colour. */
export function bandZone(feature: Feature<Geometry | null>): number | null {
  const props = feature.properties;
  if (!props || isLandBand(props)) return null;
  for (const id of [props.zone, props.zoneId]) {
    const match = typeof id === "string" ? /^zone_(\d)$/.exec(id) : null;
    if (match) return Math.min(HIGHEST_ZONE, Number(match[1]));
  }
  const sub = props["ixmap-subgroup"];
  if (sub === "coastlines") return 0;
  const fromSub = typeof sub === "string" ? /^Altitude-(\d)$/.exec(sub)?.[1] : undefined;
  if (fromSub) return Math.min(HIGHEST_ZONE, Number(fromSub));
  const fill = props.fill ?? props._fillColor;
  return typeof fill === "string" ? (getZoneByColor(fill)?.sortOrder ?? null) : null;
}

/** The stored properties that give a band limits of its own; its zone is read by `bandZone`. */
interface BandProperties {
  elevationMin?: number | string;
  elevationMax?: number | string;
}

const finite = (value: number | string | undefined): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/**
 * A band's metres: its own stored limits, else its zone's (`ELEVATION_ZONES`), whose name comes with them; null for a
 * band with neither.
 */
export function bandRange(
  properties: BandProperties
): { min: number; max: number; zoneName?: string } | null {
  const zone = bandZone({ type: "Feature", geometry: null, properties });
  const canonical = zone === null ? undefined : ELEVATION_ZONES[zone];
  const min = finite(properties.elevationMin) ?? canonical?.elevationMin;
  const max = finite(properties.elevationMax) ?? canonical?.elevationMax;
  return min === undefined || max === undefined
    ? null
    : { min, max, zoneName: canonical?.zoneName };
}

/** The highest of the altitude bands over one spot; bands overlap, and their rows come in no order of height. */
export function highestBand<T extends { properties: BandProperties }>(
  bands: readonly T[]
): T | undefined {
  return bands.reduce<T | undefined>((best, band) => {
    if (!best) return band;
    const [a, b] = [bandRange(band.properties), bandRange(best.properties)];
    if (!a || !b) return a ? band : best;
    return a.min > b.min || (a.min === b.min && a.max > b.max) ? band : best;
  }, undefined);
}

function clampIndex(i: number, size: number): number {
  return i < 0 ? 0 : i >= size ? size - 1 : i;
}

function polygonsOf(geometry: Geometry | null | undefined): Ring[][] {
  if (geometry?.type === "Polygon") return [geometry.coordinates];
  return geometry?.type === "MultiPolygon" ? geometry.coordinates : [];
}

function isPosition(p: Position | undefined): p is Position {
  return p !== undefined && Number.isFinite(p[0]) && Number.isFinite(p[1]);
}

/**
 * Even-odd scanline fill of one polygon (outer ring plus holes) at a time. A ring's longitudes are
 * unwrapped so each edge takes the short way around the globe; the polygon is then drawn at -360°,
 * 0° and +360° so whatever crosses ±180 lands on both sides.
 */
class ScanlineFiller {
  private readonly rows: number[][];

  constructor(
    private readonly width: number,
    private readonly height: number
  ) {
    this.rows = Array.from({ length: height }, () => []);
  }

  fillGeometry(geometry: Geometry | null | undefined, fill: SpanFill): void {
    for (const polygon of polygonsOf(geometry)) {
      for (const ring of unwrapPolygon(polygon)) this.collect(ring);
      this.flush(fill);
    }
  }

  /** Add the ring's edge crossings, at every 360° copy that can reach the map, to the rows it spans. */
  private collect(ring: UnwrappedRing): void {
    const { xs, ys } = ring;
    let xMin = Infinity;
    let xMax = -Infinity;
    for (const x of xs) {
      xMin = Math.min(xMin, x);
      xMax = Math.max(xMax, x);
    }
    for (const shift of [-360, 0, 360]) {
      if (xMax + shift <= -180 || xMin + shift >= 180) continue;
      for (let i = 0; i < xs.length - 1; i++) {
        this.addEdge(xs[i]! + shift, ys[i]!, xs[i + 1]! + shift, ys[i + 1]!);
      }
    }
  }

  private addEdge(x0: number, y0: number, x1: number, y1: number): void {
    if (y0 === y1) return;
    const dLat = 180 / this.height;
    const yLow = Math.min(y0, y1);
    const yHigh = Math.max(y0, y1);
    // Rows whose centre latitude c satisfies yLow <= c < yHigh
    const first = Math.max(0, Math.floor((90 - yHigh) / dLat - 0.5) + 1);
    const last = Math.min(this.height - 1, Math.floor((90 - yLow) / dLat - 0.5));
    const slope = (x1 - x0) / (y1 - y0);
    for (let r = first; r <= last; r++) {
      this.rows[r]!.push(x0 + (90 - (r + 0.5) * dLat - y0) * slope);
    }
  }

  /** Pair the sorted crossings of each touched row into spans, then clear the rows. */
  private flush(fill: SpanFill): void {
    const dLng = 360 / this.width;
    for (let r = 0; r < this.height; r++) {
      const crossings = this.rows[r]!;
      if (crossings.length === 0) continue;
      crossings.sort((a, b) => a - b);
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        // Pixels whose centre longitude lies in [a, b)
        const x0 = Math.max(0, Math.ceil((crossings[k]! + 180) / dLng - 0.5));
        const x1 = Math.min(this.width, Math.ceil((crossings[k + 1]! + 180) / dLng - 0.5));
        if (x1 > x0) fill(r * this.width, x0, x1);
      }
      crossings.length = 0;
    }
  }
}

/** An edge spanning the whole map is a planar edge (along a pole or the frame), not a seam crossing. */
const FULL_TURN = 359.99;

/** Longitude travelled along an edge: the short way round the globe unless it spans the whole map. */
function lngStep(from: Position, to: Position): number {
  const d = to[0]! - from[0]!;
  if (Math.abs(d) >= FULL_TURN || Math.abs(d) <= 180) return d;
  return d > 0 ? d - 360 : d + 360;
}

/**
 * The ring with continuous longitudes, or null when it is unusable. A ring that winds once around a
 * pole ends 360° from where it started; it is closed over that pole so the cap is what gets filled.
 */
function unwrap(ring: Ring): UnwrappedRing | null {
  if (ring.length < 3 || !ring.every(isPosition)) return null;
  const first = ring[0]!;
  const last = ring[ring.length - 1]!;
  const closed = first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
  const xs = [first[0]!];
  const ys = [first[1]!];
  let latSum = first[1]!;
  for (let i = 1; i < closed.length; i++) {
    xs.push(xs[i - 1]! + lngStep(closed[i - 1]!, closed[i]!));
    ys.push(closed[i]![1]!);
    latSum += closed[i]![1]!;
  }
  if (Math.abs(xs[xs.length - 1]! - xs[0]!) > 180) {
    const pole = latSum < 0 ? -90 : 90;
    xs.push(xs[xs.length - 1]!, xs[0]!, xs[0]!);
    ys.push(pole, pole, ys[0]!);
  }
  return { xs, ys };
}

/** A polygon's usable rings with continuous longitudes, the outer one first; none when that one is unusable. */
function unwrapPolygon([outer, ...holes]: Ring[]): UnwrappedRing[] {
  const exterior = outer && unwrap(outer);
  if (!exterior) return [];
  return [exterior, ...holes.map(unwrap).filter((ring) => ring !== null)];
}
