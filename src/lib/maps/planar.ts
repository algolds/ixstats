import type { Position } from "geojson";
import { signedRingArea } from "./ring-assembly";

/** Euclidean distance between two positions treated as planar degrees. */
export function distanceDeg(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const dx = a[0]! - b[0]!;
  const dy = a[1]! - b[1]!;
  return Math.sqrt(dx * dx + dy * dy);
}

/** Squared distance from point (px, py) to the bounding box of segment a-b; a cheap lower bound for pruning. */
export function boxDistanceSq(
  px: number,
  py: number,
  a: ArrayLike<number>,
  b: ArrayLike<number>
): number {
  const dx = Math.max(Math.min(a[0]!, b[0]!) - px, 0, px - Math.max(a[0]!, b[0]!));
  const dy = Math.max(Math.min(a[1]!, b[1]!) - py, 0, py - Math.max(a[1]!, b[1]!));
  return dx * dx + dy * dy;
}

/** Project a point onto a line segment, returning the closest point on the segment. */
export function projectPointToSegment(p: Position, a: Position, b: Position): Position {
  const dx = b[0]! - a[0]!;
  const dy = b[1]! - a[1]!;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-20) return a;

  const t = Math.max(0, Math.min(1, ((p[0]! - a[0]!) * dx + (p[1]! - a[1]!) * dy) / lenSq));
  return [a[0]! + t * dx, a[1]! + t * dy];
}

/**
 * True when the segment a-b runs along `path`, a line from a to b: the path strays no further from it than the segment's
 * corners and the path can both be off (twice `tolerance`), so a long edge takes in no peninsula or bay; and the ground
 * between them is no wider than `tolerance` on average.
 */
export function runsAlong(path: Position[], a: Position, b: Position, tolerance: number): boolean {
  const length = distanceDeg(a, b);
  const [ux, uy] = [(b[0]! - a[0]!) / length, (b[1]! - a[1]!) / length];
  const near = 2 * tolerance;
  let ground = 0;
  let from = { along: 0, off: 0 };
  for (const p of [...path, b]) {
    const [dx, dy] = [p[0]! - a[0]!, p[1]! - a[1]!];
    const to = { along: dx * ux + dy * uy, off: Math.abs(dy * ux - dx * uy) };
    if (to.off > near || to.along < -near || to.along > length + near) return false;
    ground += (Math.abs(to.along - from.along) * (from.off + to.off)) / 2;
    from = to;
  }
  return ground <= tolerance * length;
}

/**
 * True when a snapped ring still holds its ground: less than half of its area came or went. A strip narrower than the
 * snap tolerance would be folded onto the border beside it, and an islet onto one point.
 */
export function keepsGround(ring: Position[], snapped: Position[]): boolean {
  const area = Math.abs(signedRingArea(ring));
  return Math.abs(Math.abs(signedRingArea(snapped)) - area) < area / 2;
}
