/**
 * River channels for terrain synthesis.
 *
 * Drawn rivers are rasterized onto the grid and oriented to flow toward the sea (or the lower band). The bands win over
 * the rivers: where a river, walked from source to mouth, steps into a higher band than the last one it was in, that
 * stretch is a conflict. It is listed for the editor's fix pass and left out of the channel, and no pixel leaves its band
 * to carve it. The rest of each river is carved as a monotone channel inside its band.
 */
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
  /** Pixel centres `[lng, lat]` of the conflicting stretch, source side first. */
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
  conflicts: RiverConflict[];
}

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

/**
 * Walk one oriented river source to mouth: pixels at or below the last good band level are kept (in `mask` and the
 * returned list), a run above it is a conflict, and a sea pixel ends the run and starts the next stretch afresh.
 */
function splitRiver(
  river: RiverLine,
  path: readonly number[],
  bands: BandLimits,
  width: number,
  height: number,
  mask: Uint8Array,
  conflicts: RiverConflict[]
): Int32Array {
  const kept: number[] = [];
  let run: Array<[number, number]> = [];
  let good = -1;
  const closeRun = (): void => {
    if (run.length === 0) return;
    conflicts.push({ riverId: river.id, segment: run, reason: "uphill_band" });
    run = [];
  };
  for (const pixel of path) {
    const level = levelAt(bands, pixel);
    if (level === 0) {
      closeRun();
      good = -1;
    } else if (good !== -1 && level > good) {
      run.push(centreOf(pixel, width, height));
    } else {
      closeRun();
      kept.push(pixel);
      mask[pixel] = 1;
      good = level;
    }
  }
  closeRun();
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
  const conflicts: RiverConflict[] = [];
  const order = rivers.map((river) => {
    const path = rasterize(river.coordinates, width, height);
    if (path.length < 2) return new Int32Array(0);
    orient(path, bands);
    return splitRiver(river, path, bands, width, height, mask, conflicts);
  });
  return { mask, order, conflicts };
}

/**
 * Carve each channel in place, source to mouth: a pixel becomes `min(h, max(floor, previous - 0.5))`, so the bed never
 * rises and stays inside its band: it is non-increasing, falling 0.5 m a pixel and flat at the floor where it would
 * otherwise leave the band. A pixel is never raised. A step up to a higher band can only follow a sea gap (conflicts are
 * not in `order`), where `splitRiver` starts a new stretch, so the profile starts afresh there. Run after the base
 * field and detail, which it reads.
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
      if (level > previousLevel) previous = Infinity;
      const bed = Math.min(
        metres[pixel]!,
        Math.max(landFloor(limits.floor), previous - CHANNEL_DROP)
      );
      metres[pixel] = bed;
      previous = bed;
      previousLevel = level;
    }
  }
}
