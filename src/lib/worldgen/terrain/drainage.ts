/**
 * A realm's drainage, worked out once from its finished heights (the relief step) and stored, so the editor's
 * "Generate rivers here" only reads it: the river network down to `NETWORK_MIN_AREA_KM2` and the lakes that pool in
 * its depressions. Grids are the equirectangular sphere grid of `flow.ts` (pixel centres at lng `-180 + (x + 0.5)·360/w`,
 * lat `90 - (y + 0.5)·180/h`).
 */
import type { HeightGrid } from "~/lib/worldgen/relief";
import { fillDepressions } from "./depressions";
import { buildFlow } from "./flow";

/** The drainage grid's width: half the 8192px DEM, about 10 km a pixel on an Earth-sized planet. */
export const DRAINAGE_WIDTH = 4096;
/** The smallest catchment kept in the stored network, km² on an Earth-sized planet (about 20 pixels). */
export const NETWORK_MIN_AREA_KM2 = 2000;
/** Water this deep (filled height over the ground) pools into a lake. */
export const LAKE_MIN_DEPTH_M = 10;
/** A pool smaller than this many pixels (about 800 km² on Earth) is a pond in the grid, not a lake. */
const LAKE_MIN_PIXELS = 8;
/**
 * A pool larger than this (about 80,000 km², Lake Superior's size) is an enclosed basin filled to its rim, a desert
 * like the Tarim or the Great Basin, not a lake: it is left dry. Its rivers still run across it to the sea.
 */
const LAKE_MAX_PIXELS = 800;

/**
 * One river line, source to mouth or to the confluence where it joins a larger one (its last pixel, shared with the
 * line it joins). `areas[k]` is the catchment at `pixels[k]` in whole km², so a line can be cut to a larger threshold.
 */
export interface DrainageLine {
  pixels: number[];
  areas: number[];
}

/** A lake: its outline as pixel-corner points `[x, y]` (x may run past the width across ±180), and its deepest depth. */
export interface DrainageLake {
  ring: Array<[number, number]>;
  depthM: number;
  pixels: number;
}

export interface Drainage {
  width: number;
  height: number;
  lines: DrainageLine[];
  lakes: DrainageLake[];
}

/** `grid` averaged down to `width` (a whole fraction of its width), or `grid` itself when it is already that wide. */
export function downsampleHeights(grid: HeightGrid, width: number): HeightGrid {
  const k = grid.width / width;
  if (k <= 1) return grid;
  if (!Number.isInteger(k)) throw new Error(`Cannot average ${grid.width}px down to ${width}px`);
  const height = width / 2;
  const metres = new Float32Array(width * height);
  for (let y = 0; y < grid.height; y++) {
    const row = Math.floor(y / k) * width;
    for (let x = 0; x < grid.width; x++) {
      metres[row + Math.floor(x / k)]! += grid.metres[y * grid.width + x]!;
    }
  }
  const cells = k * k;
  for (let i = 0; i < metres.length; i++) metres[i]! /= cells;
  return { width, height, metres };
}

/**
 * Works out `grid`'s drainage. Sea (height ≤ 0) is base level; every depression is filled (no ceiling: water always
 * finds its way to the sea), and filled water at least `LAKE_MIN_DEPTH_M` deep becomes a lake. `grid` is not changed.
 * A grid with no sea has nowhere to drain and gets no drainage.
 */
export function traceDrainage(grid: HeightGrid, minAreaKm2 = NETWORK_MIN_AREA_KM2): Drainage {
  const { width: w, height: h } = grid;
  const n = w * h;
  const outlet = new Uint8Array(n);
  const zoneGrid = new Uint8Array(n);
  let sea = 0;
  for (let i = 0; i < n; i++) {
    if (grid.metres[i]! <= 0) {
      outlet[i] = 1;
      sea++;
    } else zoneGrid[i] = 1;
  }
  if (sea === 0 || sea === n) return { width: w, height: h, lines: [], lakes: [] };

  const filled: HeightGrid = { width: w, height: h, metres: grid.metres.slice() };
  fillDepressions(filled, { zoneGrid, zones: [{ min: 0, max: Infinity }] }, outlet);
  const flow = buildFlow(filled, outlet);
  return {
    width: w,
    height: h,
    lines: riverLines(flow.receiver, flow.area, outlet, minAreaKm2 * 1e6),
    lakes: lakes(grid.metres, filled.metres, w, h),
  };
}

/**
 * Splits the river pixels (catchment ≥ `minArea` m²) into lines. Each river pixel continues the line of its largest
 * river donor, so the main stem runs unbroken and each tributary is its own line ending on the stem.
 */
function riverLines(
  receiver: Int32Array,
  area: Float32Array,
  outlet: Uint8Array,
  minArea: number
): DrainageLine[] {
  const n = receiver.length;
  const isRiver = (i: number) => outlet[i] === 0 && area[i]! >= minArea;
  const main = new Int32Array(n).fill(-1);
  const hasDonor = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = receiver[i]!;
    if (!isRiver(i) || r === i) continue;
    hasDonor[r] = 1;
    if (main[r] === -1 || area[i]! > area[main[r]!]!) main[r] = i;
  }
  const lines: DrainageLine[] = [];
  const start = (i: number) => {
    const pixels = [i];
    const areas = [Math.round(area[i]! / 1e6)];
    let p = i;
    for (;;) {
      const r = receiver[p]!;
      if (r === p) break;
      pixels.push(r);
      areas.push(Math.round(area[r]! / 1e6));
      if (main[r] !== p || !isRiver(r)) break;
      p = r;
    }
    if (pixels.length >= 2) lines.push({ pixels, areas });
  };
  // Lines start at heads only: every other river pixel has a main donor, whose line runs on through it
  for (let i = 0; i < n; i++) if (isRiver(i) && hasDonor[i] === 0) start(i);
  return lines;
}

/** Lakes: land where the filled water stands at least `LAKE_MIN_DEPTH_M` above the ground, as 4-connected regions. */
function lakes(ground: Float32Array, filled: Float32Array, w: number, h: number): DrainageLake[] {
  const n = w * h;
  const wet = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (ground[i]! > 0 && filled[i]! - ground[i]! >= LAKE_MIN_DEPTH_M) wet[i] = 1;
  }
  const seen = new Uint8Array(n);
  const found: DrainageLake[] = [];
  const stack: number[] = [];
  for (let s = 0; s < n; s++) {
    if (wet[s] === 0 || seen[s] === 1) continue;
    const region: number[] = [];
    let depthM = 0;
    seen[s] = 1;
    stack.push(s);
    while (stack.length > 0) {
      const i = stack.pop()!;
      region.push(i);
      depthM = Math.max(depthM, filled[i]! - ground[i]!);
      const x = i % w;
      const y = (i - x) / w;
      for (const j of [
        y * w + ((x + w - 1) % w),
        y * w + ((x + 1) % w),
        y > 0 ? i - w : -1,
        y < h - 1 ? i + w : -1,
      ]) {
        if (j >= 0 && wet[j] === 1 && seen[j] === 0) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    if (region.length >= LAKE_MIN_PIXELS && region.length <= LAKE_MAX_PIXELS) {
      found.push({ ring: outline(region, w), depthM: Math.round(depthM), pixels: region.length });
    }
  }
  return found;
}

/**
 * The outer outline of a 4-connected pixel region, as pixel-corner points, walked from its pixels' exposed edges.
 * ponytail: holes (islands in a lake) are dropped; the lake covers them.
 * A region across ±180 is unwrapped (x past the width) so its outline stays one ring.
 */
export function outline(region: readonly number[], w: number): Array<[number, number]> {
  const xs = region.map((i) => i % w);
  // a region touching both edges crosses ±180: shift its western part east by a whole width
  const wraps = xs.includes(0) && xs.includes(w - 1);
  const member = new Set<string>();
  const cell = region.map((i, k) => {
    const y = (i - xs[k]!) / w;
    const x = wraps && xs[k]! < w / 2 ? xs[k]! + w : xs[k]!;
    member.add(`${x},${y}`);
    return [x, y] as const;
  });
  // exposed edges, clockwise on screen (y down): each maps its start corner to its end corner
  const next = new Map<string, string>();
  const edge = (ax: number, ay: number, bx: number, by: number) =>
    next.set(`${ax},${ay}`, `${bx},${by}`);
  for (const [x, y] of cell) {
    if (!member.has(`${x},${y - 1}`)) edge(x, y, x + 1, y);
    if (!member.has(`${x + 1},${y}`)) edge(x + 1, y, x + 1, y + 1);
    if (!member.has(`${x},${y + 1}`)) edge(x + 1, y + 1, x, y + 1);
    if (!member.has(`${x - 1},${y}`)) edge(x, y + 1, x, y);
  }
  // the outer ring is the one through the region's top-left corner
  let top = cell[0]!;
  for (const c of cell) if (c[1] < top[1] || (c[1] === top[1] && c[0] < top[0])) top = c;
  const first = `${top[0]},${top[1]}`;
  const ring: Array<[number, number]> = [];
  let at = first;
  do {
    const [x, y] = at.split(",").map(Number) as [number, number];
    ring.push([x, y]);
    at = next.get(at) ?? first;
  } while (at !== first && ring.length <= next.size);
  return ring;
}
