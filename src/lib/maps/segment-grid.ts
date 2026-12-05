/**
 * Uniform grid of line segments for "nearest point on any segment within tolerance" queries, so the
 * editor's snapping looks at the few segments near the cursor instead of every segment of every layer.
 * Answers match a full scan in run order exactly, ties included (the first nearest segment wins).
 */

import type { Position } from "geojson";

/** Cell size in degrees: snap tolerances are ~0.015°, so a query touches one to four cells. */
const CELL_DEG = 0.25;
/** Offset so the latitude cell index never borrows into the longitude part of the numeric key
 * (holds for any latitude within ±1000°; any longitude works). */
const KEY_OFFSET = 4096;
/** A segment whose box spans more cells than this is checked on every query instead of filed. */
const MAX_CELLS_PER_SEGMENT = 10_000;

export interface SegmentGrid {
  /** Segment endpoints, four numbers per segment, in scan order (the segment id is its index). */
  coords: Float64Array;
  cells: Map<number, number[]>;
  /** Populated grid cell bounds so queries never iterate outside occupied cells. */
  minGx: number;
  maxGx: number;
  minGy: number;
  maxGy: number;
  /** Segments too large to file per cell. */
  large: number[];
  /** The query that last visited each segment, so one found in several cells is measured once. */
  seen: Uint32Array;
  query: number;
}

const cellOf = (deg: number) => Math.floor(deg / CELL_DEG);
const cellKey = (gx: number, gy: number) => (gx + KEY_OFFSET) * (2 * KEY_OFFSET) + gy + KEY_OFFSET;

interface GridBounds {
  minGx: number;
  maxGx: number;
  minGy: number;
  maxGy: number;
}

function fileSegment(
  cells: Map<number, number[]>,
  large: number[],
  bounds: GridBounds,
  id: number,
  a: Position,
  b: Position
) {
  const [x0, x1] = [cellOf(Math.min(a[0]!, b[0]!)), cellOf(Math.max(a[0]!, b[0]!))];
  const [y0, y1] = [cellOf(Math.min(a[1]!, b[1]!)), cellOf(Math.max(a[1]!, b[1]!))];
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS_PER_SEGMENT) {
    large.push(id);
    return;
  }
  if (x0 < bounds.minGx) bounds.minGx = x0;
  if (x1 > bounds.maxGx) bounds.maxGx = x1;
  if (y0 < bounds.minGy) bounds.minGy = y0;
  if (y1 > bounds.maxGy) bounds.maxGy = y1;
  for (let gx = x0; gx <= x1; gx++) {
    for (let gy = y0; gy <= y1; gy++) {
      const key = cellKey(gx, gy);
      const list = cells.get(key);
      if (list) list.push(id);
      else cells.set(key, [id]);
    }
  }
}

/** Index every segment of the given runs (lines and rings), in order. */
export function buildSegmentGrid(runs: Iterable<Position[]>): SegmentGrid {
  const coords: number[] = [];
  const cells = new Map<number, number[]>();
  const large: number[] = [];
  const bounds: GridBounds = {
    minGx: Infinity,
    maxGx: -Infinity,
    minGy: Infinity,
    maxGy: -Infinity,
  };
  for (const run of runs) {
    for (let i = 0; i < run.length - 1; i++) {
      const a = run[i]!;
      const b = run[i + 1]!;
      fileSegment(cells, large, bounds, coords.length / 4, a, b);
      coords.push(a[0]!, a[1]!, b[0]!, b[1]!);
    }
  }
  const count = coords.length / 4;
  return {
    coords: Float64Array.from(coords),
    cells,
    minGx: bounds.minGx,
    maxGx: bounds.maxGx,
    minGy: bounds.minGy,
    maxGy: bounds.maxGy,
    large,
    seen: new Uint32Array(count),
    query: 0,
  };
}

interface Nearest {
  point: Position;
  dist: number;
  id: number;
}

/** The nearest point on any indexed segment within `tolerance` of `p`, or null. */
export function nearestSegmentPoint(
  grid: SegmentGrid,
  p: Position,
  tolerance: number
): Nearest | null {
  if (!Number.isFinite(tolerance) || tolerance < 0) return null;
  // A new stamp per query; on wrap-around, forget every old stamp
  const q = (grid.query = grid.query === 0xffffffff ? 1 : grid.query + 1);
  if (q === 1) grid.seen.fill(0);
  const { coords, seen } = grid;
  const px = p[0]!;
  const py = p[1]!;
  const tolSq = tolerance * tolerance;
  let bestDistSq = Infinity;
  let bestId = -1;
  let bestX = 0;
  let bestY = 0;

  const visit = (id: number) => {
    if (seen[id] === q) return;
    seen[id] = q;
    const o = id * 4;
    const ax = coords[o]!;
    const ay = coords[o + 1]!;
    const bx = coords[o + 2]!;
    const by = coords[o + 3]!;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let projX = ax;
    let projY = ay;
    if (lenSq >= 1e-20) {
      let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      projX = ax + t * dx;
      projY = ay + t * dy;
    }
    const ex = px - projX;
    const ey = py - projY;
    const distSq = ex * ex + ey * ey;
    if (distSq > tolSq) return;
    if (bestId === -1 || distSq < bestDistSq || (distSq === bestDistSq && id < bestId)) {
      bestDistSq = distSq;
      bestId = id;
      bestX = projX;
      bestY = projY;
    }
  };

  if (grid.minGx <= grid.maxGx) {
    const x0 = Math.max(grid.minGx, cellOf(px - tolerance));
    const x1 = Math.min(grid.maxGx, cellOf(px + tolerance));
    const y0 = Math.max(grid.minGy, cellOf(py - tolerance));
    const y1 = Math.min(grid.maxGy, cellOf(py + tolerance));
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        grid.cells.get(cellKey(gx, gy))?.forEach(visit);
      }
    }
  }
  grid.large.forEach(visit);
  return bestId === -1 ? null : { point: [bestX, bestY], dist: Math.sqrt(bestDistSq), id: bestId };
}
