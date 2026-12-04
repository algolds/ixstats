/**
 * The D8 flow graph of terrain synthesis, on the equirectangular sphere grid.
 *
 * Every pixel drains to the neighbour with the steepest drop (height difference over metric distance), so the graph
 * is a forest rooted at the outlets (sea, lakes, basins) and at pits with no lower neighbour. The depression filler,
 * the erosion solver and the quality metrics all run on it, so it is built from typed arrays alone: CSR donor lists,
 * an iterative depth-first stack, no recursion and no per-pixel allocation, for grids of tens of millions of pixels.
 */
import { kmPerDegreeLat, kmPerDegreeLng } from "~/lib/maps/planet";
import type { HeightGrid } from "~/lib/worldgen/relief";

export interface FlowGraph {
  /** The pixel each pixel drains to; a sink or outlet is its own receiver. */
  receiver: Int32Array;
  /** Metres from each pixel to its receiver (0 for a sink or outlet). */
  distance: Float32Array;
  /** Every pixel once, each receiver before its donors. */
  stack: Int32Array;
  /** Drainage area in m²: the pixel's own area plus everything draining through it. */
  area: Float32Array;
}

/** Neighbour slots, in the order `neighbours` writes them. */
const WEST = 0;
const EAST = 1;
const NORTH = 2;
const SOUTH = 3;
const NORTH_WEST = 4;
const NORTH_EAST = 5;
const SOUTH_WEST = 6;
const SOUTH_EAST = 7;
const SLOTS = 8;

/** Pixel (x, y)'s row, 0-based from the north. */
function rowOf(i: number, w: number): number {
  return Math.floor(i / w);
}

/**
 * Writes the eight neighbours of pixel `i` into `out` (west, east, north, south, then the four diagonals) and returns
 * how many: always 8. x wraps at the antimeridian. Above row 0 at column x lies row 0 at column (x + w/2) % w, the
 * far side of the pole (its diagonals are the columns either side of it), and likewise below the last row.
 * `w` must be even and at least 6 so that no two slots name the same pixel.
 */
export function neighbours(i: number, w: number, h: number, out: Int32Array): number {
  const y = rowOf(i, w);
  const x = i - y * w;
  const west = x === 0 ? w - 1 : x - 1;
  const east = x === w - 1 ? 0 : x + 1;
  let north = (y - 1) * w;
  let south = (y + 1) * w;
  let northX = x;
  let southX = x;
  if (y === 0) {
    north = 0;
    northX = (x + (w >> 1)) % w;
  }
  if (y === h - 1) {
    south = y * w;
    southX = (x + (w >> 1)) % w;
  }
  const nWest = northX === 0 ? w - 1 : northX - 1;
  const nEast = northX === w - 1 ? 0 : northX + 1;
  const sWest = southX === 0 ? w - 1 : southX - 1;
  const sEast = southX === w - 1 ? 0 : southX + 1;
  out[WEST] = y * w + west;
  out[EAST] = y * w + east;
  out[NORTH] = north + northX;
  out[SOUTH] = south + southX;
  out[NORTH_WEST] = north + nWest;
  out[NORTH_EAST] = north + nEast;
  out[SOUTH_WEST] = south + sWest;
  out[SOUTH_EAST] = south + sEast;
  return SLOTS;
}

/** The size in metres of a pixel in row `y`: `dx` along the row at that latitude, `dy` between rows. */
export function pixelSize(y: number, w: number, h: number): { dx: number; dy: number } {
  const lat = 90 - ((y + 0.5) * 180) / h;
  return {
    dx: ((kmPerDegreeLng(lat) * 360) / w) * 1000,
    dy: ((kmPerDegreeLat() * 180) / h) * 1000,
  };
}

/** Metres to each neighbour slot of a pixel, per row. Diagonals use the mean row width of the two rows they join. */
type SlotDistances = {
  dx: Float64Array;
  dy: number;
  diagNorth: Float64Array;
  diagSouth: Float64Array;
};

function slotDistances(w: number, h: number): SlotDistances {
  const dx = new Float64Array(h);
  for (let y = 0; y < h; y++) dx[y] = pixelSize(y, w, h).dx;
  const dy = pixelSize(0, w, h).dy;
  const diagNorth = new Float64Array(h);
  const diagSouth = new Float64Array(h);
  for (let y = 0; y < h; y++) {
    // across a pole the neighbour is in the same row, so the row's own width applies
    const above = y === 0 ? dx[0]! : (dx[y]! + dx[y - 1]!) / 2;
    const below = y === h - 1 ? dx[y]! : (dx[y]! + dx[y + 1]!) / 2;
    diagNorth[y] = Math.hypot(above, dy);
    diagSouth[y] = Math.hypot(below, dy);
  }
  return { dx, dy, diagNorth, diagSouth };
}

/** The distance in metres from a pixel in row `y` to the neighbour in `slot`. */
function slotDistance(d: SlotDistances, y: number, slot: number): number {
  if (slot <= EAST) return d.dx[y]!;
  if (slot <= SOUTH) return d.dy;
  return slot <= NORTH_EAST ? d.diagNorth[y]! : d.diagSouth[y]!;
}

/** Fills `receiver` and `distance`: the steepest-descent neighbour of every pixel that is not an outlet. */
function findReceivers(
  grid: HeightGrid,
  outlet: Uint8Array,
  receiver: Int32Array,
  distance: Float32Array
): void {
  const { width: w, height: h, metres } = grid;
  const d = slotDistances(w, h);
  const nb = new Int32Array(SLOTS);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      receiver[i] = i;
      if (outlet[i] === 1) continue;
      neighbours(i, w, h, nb);
      let steepest = 0;
      for (let slot = 0; slot < SLOTS; slot++) {
        const dist = slotDistance(d, y, slot);
        const slope = (metres[i]! - metres[nb[slot]!]!) / dist;
        if (slope <= steepest) continue;
        steepest = slope;
        receiver[i] = nb[slot]!;
        distance[i] = dist;
      }
    }
  }
}

/** Reusable scratch buffers for repeated `buildFlow` calls (e.g. inside `erode`'s iteration loop). */
export interface FlowWorkspace {
  receiver: Int32Array;
  distance: Float32Array;
  offset: Int32Array;
  donors: Int32Array;
  fill: Int32Array;
  stack: Int32Array;
  pending: Int32Array;
  area: Float32Array;
}

export function createFlowWorkspace(n: number): FlowWorkspace {
  return {
    receiver: new Int32Array(n),
    distance: new Float32Array(n),
    offset: new Int32Array(n + 1),
    donors: new Int32Array(n),
    fill: new Int32Array(n),
    stack: new Int32Array(n),
    pending: new Int32Array(n),
    area: new Float32Array(n),
  };
}

/** Donor lists in CSR form: the donors of pixel r are `donors[offset[r] .. offset[r + 1])`. */
function donorLists(
  receiver: Int32Array,
  ws?: FlowWorkspace
): { offset: Int32Array; donors: Int32Array } {
  const n = receiver.length;
  const offset = ws ? ws.offset : new Int32Array(n + 1);
  if (ws) offset.fill(0);
  for (let i = 0; i < n; i++) if (receiver[i] !== i) offset[receiver[i]! + 1]!++;
  for (let r = 0; r < n; r++) offset[r + 1]! += offset[r]!;
  const donors = ws ? ws.donors : new Int32Array(offset[n]!);
  const fill = ws ? ws.fill : new Int32Array(n);
  fill.set(offset.subarray(0, n));
  for (let i = 0; i < n; i++) if (receiver[i] !== i) donors[fill[receiver[i]!]!++] = i;
  return { offset, donors };
}

/** Every pixel once, receivers first: a depth-first walk from each self-receiver down its donors, no recursion. */
function receiverFirstStack(receiver: Int32Array, ws?: FlowWorkspace): Int32Array {
  const n = receiver.length;
  const { offset, donors } = donorLists(receiver, ws);
  const stack = ws ? ws.stack : new Int32Array(n);
  const pending = ws ? ws.pending : new Int32Array(n);
  let placed = 0;
  for (let root = 0; root < n; root++) {
    if (receiver[root] !== root) continue;
    let top = 0;
    pending[top++] = root;
    while (top > 0) {
      const at = pending[--top]!;
      stack[placed++] = at;
      for (let k = offset[at]!; k < offset[at + 1]!; k++) pending[top++] = donors[k]!;
    }
  }
  return stack;
}

/** Drainage area: each pixel's own area, summed down the stack's reverse so donors reach their receiver first. */
function drainageArea(
  grid: HeightGrid,
  receiver: Int32Array,
  stack: Int32Array,
  ws?: FlowWorkspace
): Float32Array {
  const { width: w, height: h } = grid;
  const area = ws ? ws.area : new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const { dx, dy } = pixelSize(y, w, h);
    area.fill(dx * dy, y * w, (y + 1) * w);
  }
  for (let k = stack.length - 1; k >= 0; k--) {
    const i = stack[k]!;
    if (receiver[i] !== i) area[receiver[i]!]! += area[i]!;
  }
  return area;
}

/**
 * The flow graph of `grid`. `outlet[i] = 1` marks base level (sea, lakes, basins): an outlet is its own receiver, as
 * is any pixel with no lower neighbour. Ties on slope go to the earlier slot (west, east, north, south, diagonals).
 */
export function buildFlow(grid: HeightGrid, outlet: Uint8Array, ws?: FlowWorkspace): FlowGraph {
  const n = grid.width * grid.height;
  const receiver = ws ? ws.receiver : new Int32Array(n);
  const distance = ws ? ws.distance : new Float32Array(n);
  findReceivers(grid, outlet, receiver, distance);
  const stack = receiverFirstStack(receiver, ws);
  const area = drainageArea(grid, receiver, stack, ws);
  return { receiver, distance, stack, area };
}
