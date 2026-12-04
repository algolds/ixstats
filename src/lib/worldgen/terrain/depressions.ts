/**
 * Depression filling for terrain synthesis: Barnes priority-flood + epsilon, with endorheic basins.
 *
 * The flood grows from the outlets (sea, lakes) inwards, always taking the lowest pixel on its frontier. A pixel the
 * flood reaches from a higher pixel is lifted to that pixel's height plus epsilon, so every pixel has a strictly lower
 * neighbour on the way to an outlet and flats drain. A band's ceiling is not exceeded to achieve this, except by
 * `CEILING_TOLERANCE` (the margin the band-match metric allows, so a flat sitting at its ceiling still drains): a
 * pixel that would have to be lifted past ceiling + tolerance is left where it is and becomes, with the rest of its
 * enclosed lowland, an endorheic basin, which is listed with the pixels that drain to it. Such a pixel waits as a
 * candidate; only when the flood has nothing left is the region of unreached land around the lowest candidate scanned
 * and its deepest pixel made the outlet, so one lowland is one basin (not one per pixel of its rim) and keeps its
 * depression: the flood continues from the bottom and only flats get the epsilon gradient. A candidate the drain from
 * that outlet does not reach waits again for its own region. A flat cannot hold the gradient for more than (room under
 * the ceiling + tolerance) / epsilon pixels from its donor (50 pixels for a flat at its ceiling), so a longer one
 * splits into several listed basins. Everything is typed arrays (binary heaps over Float32 keys, a state mask) with no
 * recursion and no per-pixel allocation, for grids of tens of millions of pixels.
 */
import type { BandLimits, HeightGrid } from "~/lib/worldgen/relief";
import { levelAt } from "./band-field";
import { buildFlow, neighbours } from "./flow";

/** Metres by which a pixel may end above its band's ceiling: the margin the band-match metric counts as in-band. */
export const CEILING_TOLERANCE = 0.5;

/** An endorheic basin: an enclosed lowland that drains nowhere but has to stay inside its band. */
export interface Basin {
  /** The basin's outlet pixel: the deepest pixel of the enclosed lowland (it keeps its own height). */
  pixel: number;
  /**
   * Extent in degrees, from pixel centres (lng `-180 + (x + 0.5)·360/w`, lat `90 - (y + 0.5)·180/h`). A basin that
   * crosses the antimeridian has `west > east`. A basin covering every column has `west` at the first column and
   * `east` at the last. Latitude does not wrap over the poles.
   */
  bbox: { west: number; south: number; east: number; north: number };
  /** Pixels that drain to the outlet along the flow graph (its catchment), itself included. */
  pixels: number;
}

/** A growing stack of pixels on a typed array. */
class PixelList {
  size = 0;
  private items = new Int32Array(1024);

  push(pixel: number): void {
    if (this.size === this.items.length) {
      const grown = new Int32Array(this.items.length * 2);
      grown.set(this.items);
      this.items = grown;
    }
    this.items[this.size++] = pixel;
  }

  at(k: number): number {
    return this.items[k]!;
  }
}

/** A binary min-heap of pixels keyed by height, on typed arrays, doubling its arrays when it is full. */
class PixelHeap {
  size = 0;
  private keys: Float32Array;
  private values: Int32Array;

  constructor(capacity: number) {
    this.keys = new Float32Array(capacity);
    this.values = new Int32Array(capacity);
  }

  private grow(): void {
    const keys = new Float32Array(this.keys.length * 2);
    const values = new Int32Array(this.values.length * 2);
    keys.set(this.keys);
    values.set(this.values);
    this.keys = keys;
    this.values = values;
  }

  push(key: number, value: number): void {
    if (this.size === this.keys.length) this.grow();
    let at = this.size++;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      if (this.keys[parent]! <= key) break;
      this.keys[at] = this.keys[parent]!;
      this.values[at] = this.values[parent]!;
      at = parent;
    }
    this.keys[at] = key;
    this.values[at] = value;
  }

  /** Removes and returns the pixel with the lowest key. */
  pop(): number {
    const top = this.values[0]!;
    const last = --this.size;
    const key = this.keys[last]!;
    const value = this.values[last]!;
    let at = 0;
    for (;;) {
      let child = 2 * at + 1;
      if (child >= last) break;
      if (child + 1 < last && this.keys[child + 1]! < this.keys[child]!) child++;
      if (this.keys[child]! >= key) break;
      this.keys[at] = this.keys[child]!;
      this.values[at] = this.values[child]!;
      at = child;
    }
    this.keys[at] = key;
    this.values[at] = value;
    return top;
  }
}

const UNSEEN = 0;
const PENDING = 1;
const SETTLED = 2;
/** Set on a pixel's state while a region scan has seen it; always cleared before the flood goes on. */
const SCANNED = 4;

interface Flood {
  grid: HeightGrid;
  bands: BandLimits;
  outlet: Uint8Array;
  epsilon: number;
  /** The frontier of the flood; each pixel is pushed at most once, so `count` slots never fill. */
  heap: PixelHeap;
  /** Land pixels that could not be lifted past their ceiling, lowest first, waiting to be made basin outlets. */
  pending: PixelHeap;
  /** Per pixel: UNSEEN, PENDING (a basin candidate) or SETTLED (outlet, or reached by the flood). */
  state: Uint8Array;
  /** Scratch for `deepestOf`: the pixels of the region being scanned. */
  region: PixelList;
  /** The outlet pixel of each basin found, in discovery order. */
  seeds: number[];
  nb: Int32Array;
}

/** The ceiling in metres of land pixel `i` (levels above the zone count are the top zone); no allocation. */
function ceilingAt(bands: BandLimits, i: number): number {
  return bands.zones[levelAt(bands, i) - 1]!.max;
}

/** Marks every outlet and sea pixel settled, then puts those next to unsettled land on the heap. */
function seedFlood(f: Flood): void {
  const { metres, width: w, height: h } = f.grid;
  const count = w * h;
  let settled = 0;
  for (let i = 0; i < count; i++) {
    if (f.outlet[i] === 1 || f.bands.zoneGrid[i] === 0) {
      f.state[i] = SETTLED;
      settled++;
    }
  }
  if (settled === 0)
    throw new Error("fillDepressions needs at least one sea or outlet pixel to drain to");
  for (let i = 0; i < count; i++) {
    if (f.state[i] !== SETTLED || !touchesLand(f, i)) continue;
    f.heap.push(metres[i]!, i);
  }
}

/** True when some neighbour of `i` is not settled yet. */
function touchesLand(f: Flood, i: number): boolean {
  const { width: w, height: h } = f.grid;
  const k = neighbours(i, w, h, f.nb);
  for (let s = 0; s < k; s++) if (f.state[f.nb[s]!] !== SETTLED) return true;
  return false;
}

/**
 * Settles land pixel `n`, reached from the settled pixel `c`: lifts it to `c` + epsilon when that fits its band, leaves
 * it alone when it is already higher, and otherwise keeps it as a basin candidate, since lifting would break its ceiling.
 */
function settle(f: Flood, n: number, c: number): void {
  const { metres } = f.grid;
  const lifted = Math.fround(metres[c]! + f.epsilon);
  if (metres[n]! < lifted) {
    if (lifted > ceilingAt(f.bands, n) + CEILING_TOLERANCE) {
      if (f.state[n] === UNSEEN) {
        f.state[n] = PENDING;
        f.pending.push(metres[n]!, n);
      }
      return;
    }
    metres[n] = lifted;
  }
  f.state[n] = SETTLED;
  f.heap.push(metres[n]!, n);
}

/** Runs the flood from the heap until it is empty. */
function drain(f: Flood): void {
  const { width: w, height: h } = f.grid;
  while (f.heap.size > 0) {
    const c = f.heap.pop();
    const k = neighbours(c, w, h, f.nb);
    for (let s = 0; s < k; s++) {
      const n = f.nb[s]!;
      if (f.state[n] !== SETTLED) settle(f, n, c);
    }
  }
}

/**
 * The lowest pixel of the unreached land connected to `start` (flood fill over pixels not yet settled). The scan marks
 * pixels with SCANNED and clears them again before it returns.
 */
function deepestOf(f: Flood, start: number): number {
  const { metres, width: w, height: h } = f.grid;
  const { region } = f;
  region.size = 0;
  f.state[start] |= SCANNED;
  region.push(start);
  let deepest = start;
  for (let k = 0; k < region.size; k++) {
    const c = region.at(k);
    if (metres[c]! < metres[deepest]!) deepest = c;
    const count = neighbours(c, w, h, f.nb);
    for (let s = 0; s < count; s++) {
      const n = f.nb[s]!;
      if (f.state[n]! >= SETTLED) continue;
      f.state[n] |= SCANNED;
      region.push(n);
    }
  }
  for (let k = 0; k < region.size; k++) f.state[region.at(k)]! &= ~SCANNED;
  return deepest;
}

/** Floods from the outlets, then from the deepest pixel of each enclosed lowland left over, which becomes its outlet. */
function flood(f: Flood): void {
  drain(f);
  while (f.pending.size > 0) {
    const candidate = f.pending.pop();
    if (f.state[candidate] === SETTLED) continue;
    const n = deepestOf(f, candidate);
    f.state[n] = SETTLED;
    f.seeds.push(n);
    f.outlet[n] = 1;
    f.heap.push(f.grid.metres[n]!, n);
    drain(f);
    // The candidate is not always the outlet, and the drain may not reach it (a lower band lying behind a higher
    // pixel): it waits again, and the next pass settles at least the deepest pixel of its region
    if (f.state[candidate] !== SETTLED) f.pending.push(f.grid.metres[candidate]!, candidate);
  }
}

/** The signed number of columns from column `from` to column `x` going the short way round a `w`-wide world. */
function columnOffset(x: number, from: number, w: number): number {
  return ((x - from + w + (w >> 1)) % w) - (w >> 1);
}

/** For every pixel the outlet or pit its flow ends at: receivers come before donors in `stack`. */
function rootsOf(receiver: Int32Array, stack: Int32Array): Int32Array {
  const root = new Int32Array(receiver.length);
  for (let k = 0; k < stack.length; k++) {
    const i = stack[k]!;
    root[i] = receiver[i] === i ? i : root[receiver[i]!]!;
  }
  return root;
}

/** Counts, extents and bounding boxes of the basins' catchments on the flow graph of the filled grid. */
function describeBasins(f: Flood): Basin[] {
  const { width: w, height: h } = f.grid;
  const n = f.seeds.length;
  if (n === 0) return [];
  const { receiver, stack } = buildFlow(f.grid, f.outlet);
  const root = rootsOf(receiver, stack);
  const index = new Map(f.seeds.map((pixel, b) => [pixel, b]));
  const pixels = new Int32Array(n);
  const minOffset = new Int32Array(n).fill(w);
  const maxOffset = new Int32Array(n).fill(-w);
  const minRow = new Int32Array(n).fill(h);
  const maxRow = new Int32Array(n).fill(-1);
  for (let i = 0; i < w * h; i++) {
    const b = index.get(root[i]!);
    if (b === undefined) continue;
    const y = Math.floor(i / w);
    const offset = columnOffset(i - y * w, f.seeds[b]! % w, w);
    pixels[b]!++;
    minOffset[b] = Math.min(minOffset[b]!, offset);
    maxOffset[b] = Math.max(maxOffset[b]!, offset);
    minRow[b] = Math.min(minRow[b]!, y);
    maxRow[b] = Math.max(maxRow[b]!, y);
  }
  const lng = (x: number) => -180 + ((x + 0.5) * 360) / w;
  const lat = (y: number) => 90 - ((y + 0.5) * 180) / h;
  return f.seeds.map((pixel, b) => {
    const around = maxOffset[b]! - minOffset[b]! + 1 >= w;
    const column = pixel % w;
    const west = around ? 0 : (column + minOffset[b]! + w) % w;
    const east = around ? w - 1 : (column + maxOffset[b]! + w) % w;
    return {
      pixel,
      pixels: pixels[b]!,
      bbox: { west: lng(west), east: lng(east), north: lat(minRow[b]!), south: lat(maxRow[b]!) },
    };
  });
}

/**
 * Fills the depressions of `grid` in place so that every land pixel drains to an outlet, and returns the endorheic
 * basins. `outlet[i] = 1` marks the pixels that are already base level (lakes); sea pixels (no band) always are, and
 * at least one pixel of one kind is required (the call throws otherwise). Land is raised only as far as its band's
 * ceiling (plus `CEILING_TOLERANCE`) allows: where the flood would have to go past a ceiling the enclosed lowland
 * stays a basin, its outlet pixel is marked in `outlet` and it is listed with its catchment on the flow graph
 * (`buildFlow` of the filled grid). Heights on every path the flood found fall by at least `epsilon` per step.
 */
export function fillDepressions(
  grid: HeightGrid,
  bands: BandLimits,
  outlet: Uint8Array,
  epsilon = 0.01
): Basin[] {
  const count = grid.width * grid.height;
  // Frontier sits on coastlines/band perimeters (a small fraction of `count`); heap auto-grows if needed.
  const initialHeap = Math.min(count, Math.max(4096, grid.width * 8));
  const f: Flood = {
    grid,
    bands,
    outlet,
    epsilon,
    heap: new PixelHeap(initialHeap),
    state: new Uint8Array(count),
    pending: new PixelHeap(1024),
    region: new PixelList(),
    seeds: [],
    nb: new Int32Array(8),
  };
  seedFlood(f);
  flood(f);
  return describeBasins(f);
}
