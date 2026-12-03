/**
 * The Terrain base map's colours: natural land cover from a realm's climate (greens where wet, tans and sand where
 * dry, tundra and ice toward the poles), softened across climate borders, warmed on high ground, then bare rock and
 * snow by height and latitude. Sea pixels are transparent (the map tints the sea itself). Pure: the server builds
 * the tiles (src/server/modules/maps/realm-terrain-base.ts).
 */
import type { HeightGrid } from "~/lib/worldgen/relief";

type Rgb = readonly [number, number, number];

/** Trewartha codes in grid order: the climate grid holds index + 1 per pixel, 0 for no climate. */
export const LANDCOVER_CLIMATES = [
  "Ar",
  "Aw",
  "Bw",
  "Bs",
  "Cs",
  "Cf",
  "Do",
  "Dc",
  "E",
  "Ft",
  "Fi",
  "H",
] as const;

/** Natural colour per climate, desaturated like a modern web map's land cover. */
const CLIMATE_COLOR: Record<(typeof LANDCOVER_CLIMATES)[number], Rgb> = {
  Ar: [93, 138, 74], // rainforest
  Aw: [138, 164, 92], // savanna
  Bw: [230, 213, 168], // desert
  Bs: [212, 196, 142], // steppe
  Cs: [168, 178, 119], // mediterranean scrub
  Cf: [127, 162, 94], // humid subtropical
  Do: [139, 173, 107], // oceanic
  Dc: [155, 176, 122], // continental
  E: [111, 141, 102], // boreal forest
  Ft: [184, 187, 164], // tundra
  Fi: [242, 244, 245], // ice cap
  H: [167, 162, 136], // highland
};
/** Land with no climate polygon over it. */
const UNKNOWN: Rgb = [169, 181, 131];
const HIGHLAND_TINT: Rgb = [194, 179, 148];
const ROCK: Rgb = [164, 154, 139];
const SNOW: Rgb = [244, 245, 243];

/** Snow line (m) by |latitude|: high in the tropics, falling toward the poles. */
const SNOWLINE: ReadonlyArray<readonly [number, number]> = [
  [0, 4800],
  [30, 4300],
  [45, 3500],
  [60, 2200],
  [75, 1000],
  [90, 0],
];
/** Bare rock starts this far below the snow line. */
const ROCK_BELOW_SNOW_M = 1300;
/** Metres over which rock, then snow, fade in. */
const ROCK_FADE_M = 600;
const SNOW_FADE_M = 400;
/** Height over which high ground warms toward the highland tint, and how far. */
const HIGHLAND_FROM_M = 1200;
const HIGHLAND_FULL_M = 3500;
const HIGHLAND_SHARE = 0.35;
/** Box blur across climate borders: radius in pixels, passes (2 passes of radius r ≈ a Gaussian). */
const BLUR_RADIUS = 2;
const BLUR_PASSES = 2;

/** The snow line (m) at a latitude. */
export function snowlineAt(latDeg: number): number {
  const lat = Math.min(90, Math.abs(latDeg));
  for (let i = 1; i < SNOWLINE.length; i++) {
    const [lat1, h1] = SNOWLINE[i]!;
    if (lat <= lat1) {
      const [lat0, h0] = SNOWLINE[i - 1]!;
      return h0 + ((lat - lat0) / (lat1 - lat0)) * (h1 - h0);
    }
  }
  return 0;
}

const smoothstep = (from: number, to: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** The base colour of a climate grid value (index + 1; 0 or out of range is no climate). */
export function climateColor(value: number): Rgb {
  const code = LANDCOVER_CLIMATES[value - 1];
  return code ? CLIMATE_COLOR[code] : UNKNOWN;
}

/** `rgb` moved `t` of the way to `to` (in place on a 3-float scratch). */
function mixInto(out: Float32Array, to: Rgb, t: number): void {
  if (t <= 0) return;
  out[0] = out[0]! + (to[0] - out[0]!) * t;
  out[1] = out[1]! + (to[1] - out[1]!) * t;
  out[2] = out[2]! + (to[2] - out[2]!) * t;
}

/** One blur pass along rows (x wraps) or columns (clamped), averaging land pixels only. */
function blurPass(
  src: Float32Array,
  dst: Float32Array,
  land: Uint8Array,
  w: number,
  h: number,
  rows: boolean
): void {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!land[i]) continue;
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let d = -BLUR_RADIUS; d <= BLUR_RADIUS; d++) {
        const j = rows ? y * w + ((x + d + w) % w) : Math.min(h - 1, Math.max(0, y + d)) * w + x;
        if (!land[j]) continue;
        r += src[j * 3]!;
        g += src[j * 3 + 1]!;
        b += src[j * 3 + 2]!;
        n++;
      }
      dst[i * 3] = r / n;
      dst[i * 3 + 1] = g / n;
      dst[i * 3 + 2] = b / n;
    }
  }
}

/** The climate colours of the land, softened across climate borders. */
function softenedClimateColors(climate: Uint8Array, land: Uint8Array, w: number, h: number) {
  const colors = new Float32Array(w * h * 3);
  for (let i = 0; i < land.length; i++) {
    if (!land[i]) continue;
    const c = climateColor(climate[i]!);
    colors[i * 3] = c[0];
    colors[i * 3 + 1] = c[1];
    colors[i * 3 + 2] = c[2];
  }
  const scratch = new Float32Array(colors.length);
  for (let pass = 0; pass < BLUR_PASSES; pass++) {
    blurPass(colors, scratch, land, w, h, true);
    blurPass(scratch, colors, land, w, h, false);
  }
  return colors;
}

/**
 * The Terrain base map as straight RGBA, north up, the size of `heights`. Land is a pixel above sea level (a DEM
 * grid's sea is below 0); `climate` holds a climate value per pixel (see LANDCOVER_CLIMATES).
 */
export function landcoverPixels(heights: HeightGrid, climate: Uint8Array): Uint8ClampedArray {
  const { width: w, height: h, metres } = heights;
  if (climate.length !== w * h) throw new Error("The climate grid must be the size of the heights");
  const land = new Uint8Array(w * h);
  for (let i = 0; i < land.length; i++) land[i] = metres[i]! > 0 ? 1 : 0;
  const colors = softenedClimateColors(climate, land, w, h);
  const out = new Uint8ClampedArray(w * h * 4);
  const px = new Float32Array(3);
  for (let y = 0; y < h; y++) {
    const snow = snowlineAt(90 - ((y + 0.5) * 180) / h);
    const rock = Math.max(0, snow - ROCK_BELOW_SNOW_M);
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!land[i]) continue;
      const m = metres[i]!;
      px[0] = colors[i * 3]!;
      px[1] = colors[i * 3 + 1]!;
      px[2] = colors[i * 3 + 2]!;
      mixInto(px, HIGHLAND_TINT, HIGHLAND_SHARE * smoothstep(HIGHLAND_FROM_M, HIGHLAND_FULL_M, m));
      mixInto(px, ROCK, smoothstep(rock, rock + ROCK_FADE_M, m));
      mixInto(px, SNOW, smoothstep(snow, snow + SNOW_FADE_M, m));
      out[i * 4] = px[0];
      out[i * 4 + 1] = px[1];
      out[i * 4 + 2] = px[2];
      out[i * 4 + 3] = 255;
    }
  }
  return out;
}
