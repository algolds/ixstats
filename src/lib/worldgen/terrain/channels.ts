/**
 * River channels for terrain synthesis.
 *
 * Drawn rivers are rasterized onto the grid and oriented to flow toward the sea (or the lower band). The bands win over
 * the rivers: where a river, walked from source to mouth, steps into a higher band than the last one it was in, that
 * stretch is a conflict. It is listed for the editor's fix pass and left out of the channel, and no pixel leaves its band
 * to carve it. The rest of each river is carved as a monotone channel inside its band. Two kinds of drawing are
 * tidied first: a river drawn as a closed outline (up one bank and down the other) becomes its centreline, and a short
 * blip into a higher band that returns to the level it came from (an edge drawn a pixel or two off) is not a conflict.
 */
import { kmPerDegreeLat, kmPerDegreeLng } from "~/lib/maps/planet";
import type { BandLimits, HeightGrid } from "~/lib/worldgen/relief";
import { bandLimitsAt, landFloor, levelAt } from "./band-field";

/** One LineString part of a drawn river: `[lng, lat]` vertices, with the id of the river row it belongs to. */
export interface RiverLine {
  id: string;
  coordinates: Array<[number, number]>;
}

/** A stretch of a river drawn uphill across bands, listed and not carved. */
export interface RiverConflict {
  riverId: string;
  /**
   * Pixel centres `[lng, lat]` of the conflicting stretch, source side first. A stretch that crosses ±180° jumps from
   * about +179 to −179 between two consecutive points: a consumer drawing it as a line must split it at the seam.
   */
  segment: Array<[number, number]>;
  reason: "uphill_band";
}

export interface Channels {
  /** 1 on every pixel of a carved channel; conflicts and sea pixels are 0. */
  mask: Uint8Array;
  /**
   * `order[k]` lists the pixels of `rivers[k]` from source to mouth, conflict segments and sea pixels left out. A
   * river shorter than two pixels once rasterized is dropped: its entry is empty.
   */
  order: Int32Array[];
  /** 1 on the pixels of a blip: a short run into a higher band that rejoins the level it left (`BLIP_KM`). */
  flat: Uint8Array;
  conflicts: RiverConflict[];
}

/**
 * A run into a higher band shorter than this, in km along the river, that comes back to the level it left is a blip
 * of the drawing and not a conflict: it stays in the channel and is carved flat at the floor of its own band.
 */
export const BLIP_KM = 15;

/** A carved channel falls by this much from one pixel to the next, in metres. */
const CHANNEL_DROP = 0.5;

/** The pixel (x unwrapped, y clamped) a longitude and latitude fall in. */
function toPixel(lng: number, lat: number, width: number, height: number): [number, number] {
  const x = Math.floor(((lng + 180) * width) / 360);
  const y = Math.floor(((90 - lat) * height) / 180);
  return [x, Math.min(Math.max(y, 0), height - 1)];
}

/** Append the Bresenham walk from (x0, y0) to (x1, y1) to `out`, x wrapping and a repeat of the last pixel skipped. */
function walkSegment(
  [x0, y0]: [number, number],
  [x1, y1]: [number, number],
  width: number,
  out: number[]
): void {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    const index = y * width + (((x % width) + width) % width);
    if (out[out.length - 1] !== index) out.push(index);
    if (x === x1 && y === y1) return;
    const doubled = 2 * err;
    if (doubled >= dy) {
      err += dy;
      x += sx;
    }
    if (doubled <= dx) {
      err += dx;
      y += sy;
    }
  }
}

/**
 * The pixels of a drawn line in drawing order. Each vertex is unwrapped to lie within half a world of the one before, so
 * a segment crossing ±180° takes the short way round the seam instead of drawing a line across the map.
 */
function rasterize(
  coordinates: ReadonlyArray<[number, number]>,
  width: number,
  height: number
): number[] {
  const path: number[] = [];
  let from: [number, number] | null = null;
  for (const [lng, lat] of coordinates) {
    const [px, y] = toPixel(lng, lat, width, height);
    let x = px;
    if (from === null) {
      path.push(y * width + (((x % width) + width) % width));
    } else {
      while (x - from[0] > width / 2) x -= width;
      while (x - from[0] < -width / 2) x += width;
      walkSegment(from, [x, y], width, path);
    }
    from = [x, y];
  }
  return path;
}

/** A drawn ring closes when its last vertex is its first, within this many degrees. */
const RING_EPSILON = 1e-9;
const MIN_RING_POINTS = 4;

type Point = [number, number];

/** Km between two points whose longitudes are continuous (not wrapped past ±180° between them). */
function kmBetween(a: Point, b: Point): number {
  const lat = (a[1] + b[1]) / 2;
  return Math.hypot((b[0] - a[0]) * kmPerDegreeLng(lat), (b[1] - a[1]) * kmPerDegreeLat());
}

/** A closed part of at least four vertices: a river drawn as an outline. */
function isRing(coordinates: ReadonlyArray<Point>): boolean {
  if (coordinates.length < MIN_RING_POINTS) return false;
  const first = coordinates[0]!;
  const last = coordinates[coordinates.length - 1]!;
  return Math.abs(first[0] - last[0]) < RING_EPSILON && Math.abs(first[1] - last[1]) < RING_EPSILON;
}

/** The ring's vertices (closing vertex dropped) with continuous longitudes; null when it winds round the world. */
function unwrapRing(coordinates: ReadonlyArray<Point>): Point[] | null {
  const out: Point[] = [[coordinates[0]![0], coordinates[0]![1]]];
  for (let i = 1; i < coordinates.length; i++) {
    let lng = coordinates[i]![0];
    const previous = out[i - 1]![0];
    while (lng - previous > 180) lng -= 360;
    while (lng - previous < -180) lng += 360;
    out.push([lng, coordinates[i]![1]]);
  }
  if (Math.abs(out[out.length - 1]![0] - out[0]![0]) > RING_EPSILON) return null;
  out.pop();
  return out;
}

/** The indices (i < j) of the two vertices farthest apart. */
function farthestPair(points: ReadonlyArray<Point>): [number, number] {
  let best = -1;
  let pair: [number, number] = [0, 0];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const km = kmBetween(points[i]!, points[j]!);
      if (km > best) {
        best = km;
        pair = [i, j];
      }
    }
  }
  return pair;
}

/** `bank` as `count` points evenly spaced by arc length, first and last vertex kept. */
function resample(bank: ReadonlyArray<Point>, count: number): Point[] {
  const along = [0];
  for (let i = 1; i < bank.length; i++)
    along.push(along[i - 1]! + kmBetween(bank[i - 1]!, bank[i]!));
  const total = along[along.length - 1]!;
  const out: Point[] = [];
  let segment = 0;
  for (let k = 0; k < count; k++) {
    const target = (total * k) / (count - 1);
    while (segment < bank.length - 2 && along[segment + 1]! < target) segment++;
    const span = along[segment + 1]! - along[segment]!;
    const t = span > 0 ? Math.min(1, Math.max(0, (target - along[segment]!) / span)) : 0;
    const a = bank[segment]!;
    const b = bank[segment + 1]!;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

/** The longitude in [-180, 180). */
const wrapLng = (lng: number): number => ((((lng + 180) % 360) + 360) % 360) - 180;

/**
 * The centreline of a river drawn as a closed outline (up one bank and back down the other): the ring is split at the
 * two vertices farthest apart, both banks are resampled by arc length to the same number of points, and each pair is
 * averaged, from one end to the other. Longitudes are continuous through the averaging, so a ring across ±180° comes
 * out right. A part that is not a ring, winds round the world or has no extent is returned as it is.
 */
export function ringCentreline(coordinates: Array<[number, number]>): Array<[number, number]> {
  const ring = isRing(coordinates) ? unwrapRing(coordinates) : null;
  if (!ring) return coordinates;
  const [i, j] = farthestPair(ring);
  if (kmBetween(ring[i]!, ring[j]!) === 0) return coordinates;
  const bankA = ring.slice(i, j + 1);
  const bankB = [...ring.slice(j), ...ring.slice(0, i + 1)].reverse();
  const count = Math.max(bankA.length, bankB.length);
  const a = resample(bankA, count);
  const b = resample(bankB, count);
  return a.map(([lng, lat], k): Point => [wrapLng((lng + b[k]![0]) / 2), (lat + b[k]![1]) / 2]);
}

/** `path` ordered source to mouth: reversed when its first pixel is in a lower band (or the sea) than its last. */
function orient(path: number[], bands: BandLimits): void {
  if (levelAt(bands, path[0]!) < levelAt(bands, path[path.length - 1]!)) path.reverse();
}

/** The `[lng, lat]` of the centre of pixel `i`. */
function centreOf(i: number, width: number, height: number): [number, number] {
  const y = Math.floor(i / width);
  const x = i - y * width;
  return [-180 + ((x + 0.5) * 360) / width, 90 - ((y + 0.5) * 180) / height];
}

/** Km between two pixels' centres, a step along a river. */
function stepKm(from: number, to: number, width: number, height: number): number {
  const a = centreOf(from, width, height);
  const b = centreOf(to, width, height);
  let dLng = Math.abs(a[0] - b[0]);
  if (dLng > 180) dLng = 360 - dLng;
  return Math.hypot(dLng * kmPerDegreeLng((a[1] + b[1]) / 2), (b[1] - a[1]) * kmPerDegreeLat());
}

/**
 * Walk one oriented river source to mouth: pixels at or below the last good band level are kept (in `mask` and the
 * returned list); a run above it that ends back at that level or lower, shorter than `BLIP_KM` from the pixel before
 * it, is a blip: kept too, and marked in `flat`. Any other run is a conflict. A sea pixel ends a run and starts the
 * next stretch afresh.
 */
function splitRiver(
  river: RiverLine,
  path: readonly number[],
  bands: BandLimits,
  width: number,
  height: number,
  channels: Pick<Channels, "mask" | "flat" | "conflicts">
): Int32Array {
  const kept: number[] = [];
  let run: number[] = [];
  let runKm = 0;
  let good = -1;
  let previous = path[0]!;
  const closeRun = (returned: boolean): void => {
    if (run.length === 0) return;
    if (returned && runKm < BLIP_KM) {
      for (const pixel of run) {
        kept.push(pixel);
        channels.mask[pixel] = 1;
        channels.flat[pixel] = 1;
      }
    } else {
      const segment = run.map((pixel) => centreOf(pixel, width, height));
      channels.conflicts.push({ riverId: river.id, segment, reason: "uphill_band" });
    }
    run = [];
    runKm = 0;
  };
  for (const pixel of path) {
    const level = levelAt(bands, pixel);
    if (level === 0) {
      closeRun(false);
      good = -1;
    } else if (good !== -1 && level > good) {
      runKm += stepKm(previous, pixel, width, height);
      run.push(pixel);
    } else {
      closeRun(true);
      kept.push(pixel);
      channels.mask[pixel] = 1;
      good = level;
    }
    previous = pixel;
  }
  closeRun(false);
  return Int32Array.from(kept);
}

/**
 * Rasterize `rivers` onto a `width` × `width / 2` grid, orient each to flow to the sea, and split off the stretches
 * drawn uphill across bands as conflicts. Bands are never broken: nothing in `mask` or `order` is a conflict pixel.
 */
export function traceRivers(
  rivers: readonly RiverLine[],
  bands: BandLimits,
  width: number
): Channels {
  const height = width / 2;
  const mask = new Uint8Array(width * height);
  const flat = new Uint8Array(width * height);
  const conflicts: RiverConflict[] = [];
  const order = rivers.map((river) => {
    const path = rasterize(ringCentreline(river.coordinates), width, height);
    if (path.length < 2) return new Int32Array(0);
    orient(path, bands);
    return splitRiver(river, path, bands, width, height, { mask, flat, conflicts });
  });
  return { mask, order, flat, conflicts };
}

/**
 * Carve each channel in place, source to mouth: a pixel becomes `min(h, max(floor, previous - 0.5))`, so the bed stays
 * inside its band: it is non-increasing, falling 0.5 m a pixel and flat at the floor where it would otherwise leave the
 * band. A pixel is never raised. A step up to a higher band follows a sea gap (conflicts are not in `order`), where
 * `splitRiver` starts a new stretch, so the profile starts afresh there; or it is a blip (`flat`), carved flat at its
 * band's floor, which is the bed's one rise: the lower band's ceiling is below that floor (canonical zones leave 1 m
 * between them), so a blip cannot be crossed lower.
 * Run after the base field and detail, which it reads.
 */
export function carveChannels(grid: HeightGrid, bands: BandLimits, channels: Channels): void {
  const { metres } = grid;
  for (const pixels of channels.order) {
    let previous = Infinity;
    let previousLevel = 0;
    for (const pixel of pixels) {
      const limits = bandLimitsAt(bands, pixel);
      if (limits === null) continue;
      const level = levelAt(bands, pixel);
      if (level > previousLevel && channels.flat[pixel] === 0) previous = Infinity;
      // A blip is carved flat at its own band's floor, the lowest the river's level allows there
      const bed =
        channels.flat[pixel] === 1
          ? Math.min(metres[pixel]!, landFloor(limits.floor))
          : Math.min(metres[pixel]!, Math.max(landFloor(limits.floor), previous - CHANNEL_DROP));
      metres[pixel] = bed;
      previous = bed;
      previousLevel = level;
    }
  }
}
