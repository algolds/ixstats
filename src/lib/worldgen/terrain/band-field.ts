/**
 * The base field of terrain synthesis: the altitude bands of `heightsFromBands`, without its creases.
 *
 * The chamfer ramp climbs linearly from each band's lower edge and so folds into a ridge line (a crease) wherever the
 * distances to the band below and above meet. Here the ramp's Laplacian is blurred, which turns each crease into a
 * smooth bump of curvature, and Poisson's equation is solved against it: the result keeps the ramp's overall rise but
 * its ridges are rounded. Where two bands meet each edge is held at its own limit (the lower band's ceiling and the
 * higher band's floor, which canonical zones put 1 m apart), so every band still ends where it must.
 */
import { heightsFromBands, type BandLimits, type HeightGrid } from "~/lib/worldgen/relief";

/** Radius in pixels of the box blur that spreads the ramp's creases; applied three times it is close to a Gaussian. */
const BLUR_RADIUS = 3;
const BLUR_PASSES = 3;
/** Successive over-relaxation of the Poisson solve. */
const OMEGA = 1.8;
const ITERATIONS = 200;
/** Land is never lower than this, in metres. */
export const MIN_LAND = 1;

/** Pixel roles in the solve (a sea pixel keeps the zero it starts with). */
const FREE = 1;
const FIXED = 2;

/** The band level of pixel `i`: 0 for sea, and levels above the zone count count as the top zone. */
export function levelAt({ zoneGrid, zones }: BandLimits, i: number): number {
  return Math.min(zoneGrid[i]!, zones.length);
}

/** The lowest a land pixel of a band with this floor may be: the floor, and at least `MIN_LAND`. */
export function landFloor(floor: number): number {
  return Math.max(floor, MIN_LAND);
}

/** The floor and ceiling in metres of the band at pixel `i`, or null for sea. */
export function bandLimitsAt(
  bands: BandLimits,
  i: number
): { floor: number; ceiling: number } | null {
  const level = levelAt(bands, i);
  if (level === 0) return null;
  const zone = bands.zones[level - 1]!;
  return { floor: zone.min, ceiling: zone.max };
}

/** The four neighbours of pixel (x, y): x wraps round the world, y stops at the poles (-1 for none). */
function neighbours(x: number, y: number, w: number, h: number, out: Int32Array): void {
  const row = y * w;
  out[0] = row + (x === 0 ? w - 1 : x - 1);
  out[1] = row + (x === w - 1 ? 0 : x + 1);
  out[2] = y === 0 ? -1 : row - w + x;
  out[3] = y === h - 1 ? -1 : row + w + x;
}

/** The 5-point Laplacian of `field`, the poles reflecting (a missing neighbour is the pixel itself). */
function laplacian(field: Float32Array, w: number, h: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(w * h);
  const nb = new Int32Array(4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      neighbours(x, y, w, h, nb);
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += nb[k] === -1 ? field[i]! : field[nb[k]!]!;
      out[i] = sum - 4 * field[i]!;
    }
  }
  return out;
}

/** One box-blur pass along rows, wrapping round the world, over land pixels only. */
function blurRows(
  src: Float32Array,
  dst: Float32Array,
  land: Uint8Array,
  w: number,
  h: number
): void {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (land[i] === 0) continue;
      let sum = 0;
      let count = 0;
      for (let d = -BLUR_RADIUS; d <= BLUR_RADIUS; d++) {
        const j = y * w + ((x + d + w) % w);
        if (land[j] === 0) continue;
        sum += src[j]!;
        count++;
      }
      dst[i] = sum / count;
    }
  }
}

/** One box-blur pass along columns, stopping at the poles, over land pixels only. */
function blurColumns(
  src: Float32Array,
  dst: Float32Array,
  land: Uint8Array,
  w: number,
  h: number
): void {
  for (let y = 0; y < h; y++) {
    const first = Math.max(-BLUR_RADIUS, -y);
    const last = Math.min(BLUR_RADIUS, h - 1 - y);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (land[i] === 0) continue;
      let sum = 0;
      let count = 0;
      for (let d = first; d <= last; d++) {
        const j = i + d * w;
        if (land[j] === 0) continue;
        sum += src[j]!;
        count++;
      }
      dst[i] = sum / count;
    }
  }
}

/** `field` blurred over the land: a three-pass box blur in each direction, sea neither read nor written. */
function blurLand(
  field: Float32Array<ArrayBuffer>,
  land: Uint8Array,
  w: number,
  h: number
): Float32Array {
  let a: Float32Array<ArrayBuffer> = field;
  let b = new Float32Array(field.length);
  for (let pass = 0; pass < BLUR_PASSES * 2; pass++) {
    if (pass % 2 === 0) blurRows(a, b, land, w, h);
    else blurColumns(a, b, land, w, h);
    [a, b] = [b, a];
  }
  return a;
}

/**
 * The value a pixel is held at when it touches another band: the floor of its band if any neighbour is lower (sea
 * included), else its ceiling if any is higher, else null (the pixel is free).
 */
function heldValue(bands: BandLimits, i: number, nb: Int32Array): number | null {
  const level = levelAt(bands, i);
  let higher = false;
  for (let k = 0; k < 4; k++) {
    if (nb[k] === -1) continue;
    const other = levelAt(bands, nb[k]!);
    if (other < level) return bands.zones[level - 1]!.min;
    if (other > level) higher = true;
  }
  return higher ? bands.zones[level - 1]!.max : null;
}

/** Each pixel's role, and `u` set to the held value on fixed pixels (land never below `MIN_LAND`). */
function classify(bands: BandLimits, u: Float32Array, w: number, h: number): Uint8Array {
  const roles = new Uint8Array(w * h);
  const nb = new Int32Array(4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (levelAt(bands, i) === 0) {
        u[i] = 0;
        continue;
      }
      neighbours(x, y, w, h, nb);
      const held = heldValue(bands, i, nb);
      roles[i] = held === null ? FREE : FIXED;
      if (held !== null) u[i] = Math.max(held, MIN_LAND);
    }
  }
  return roles;
}

/** One SOR sweep over the free pixels of one colour of the red-black checkerboard. */
function sweep(
  u: Float32Array,
  f: Float32Array,
  roles: Uint8Array,
  w: number,
  h: number,
  colour: number,
  nb: Int32Array
): void {
  for (let y = 0; y < h; y++) {
    for (let x = (y + colour) & 1; x < w; x += 2) {
      const i = y * w + x;
      if (roles[i] !== FREE) continue;
      neighbours(x, y, w, h, nb);
      let sum = 0;
      let count = 0;
      for (let k = 0; k < 4; k++) {
        if (nb[k] === -1) continue;
        sum += u[nb[k]!]!;
        count++;
      }
      u[i] = (1 - OMEGA) * u[i]! + (OMEGA * (sum - f[i]!)) / count;
    }
  }
}

/** Solve ∇²u = f on the free pixels by red-black SOR, the fixed pixels of `u` as boundary values. */
function solvePoisson(
  u: Float32Array,
  f: Float32Array,
  roles: Uint8Array,
  w: number,
  h: number
): void {
  const nb = new Int32Array(4);
  for (let it = 0; it < ITERATIONS; it++) {
    sweep(u, f, roles, w, h, 0, nb);
    sweep(u, f, roles, w, h, 1, nb);
  }
}

/** Clamp every land pixel of `u` into its band, and to at least `MIN_LAND`. */
export function clampToBands(bands: BandLimits, u: Float32Array): void {
  for (let i = 0; i < u.length; i++) {
    const limits = bandLimitsAt(bands, i);
    if (limits === null) continue;
    const lo = landFloor(limits.floor);
    const hi = Math.max(limits.ceiling, lo);
    u[i] = Math.min(Math.max(u[i]!, lo), hi);
  }
}

/**
 * Heights from altitude bands without the ramp's creases: the ramp's smoothed curvature solved for, each band edge
 * held at its own band limit (floor or ceiling), every land pixel inside its band and at least 1 m. Sea is 0. The grid
 * is `width` wide and `width / 2` high; x wraps across the antimeridian.
 */
export function bandBaseField(bands: BandLimits, width: number): HeightGrid {
  const height = width / 2;
  const ramp = heightsFromBands(bands.zoneGrid, width, height, [...bands.zones]);
  const land = new Uint8Array(width * height);
  for (let i = 0; i < land.length; i++) land[i] = levelAt(bands, i) === 0 ? 0 : 1;
  const source = blurLand(laplacian(ramp.metres, width, height), land, width, height);
  const metres = ramp.metres.slice();
  const roles = classify(bands, metres, width, height);
  solvePoisson(metres, source, roles, width, height);
  clampToBands(bands, metres);
  return { width, height, metres };
}
