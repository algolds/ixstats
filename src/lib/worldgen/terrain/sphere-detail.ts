/**
 * Relief detail for terrain synthesis, evaluated on the unit sphere so it has no tile repeat and no seam at ±180°.
 *
 * Each land pixel is lifted or sunk by domain-warped noise whose amplitude never exceeds a share of its band's span
 * or its headroom (the distance to the band's floor or ceiling), so no pixel leaves its band. Low ground gets
 * rounded fractal noise, high ground sharp ridged noise, blended over a short altitude range.
 */
import { kmPerDegree } from "~/lib/maps/planet";
import type { BandLimits, HeightGrid } from "~/lib/worldgen/relief";
import { buildNoiseConfig, fractalNoise, ridgedNoise } from "~/lib/worldgen/v2/helpers/noise";
import { bandLimitsAt } from "./band-field";

/** Strength of the domain warp, in unit-sphere radians. */
const WARP = 0.15;
const WARP_OCTAVES = 2;
/**
 * The warp's base frequency (radians⁻¹, continent-scale): fixed, not tied to the detail's wavelengths, so a 0.15 rad
 * displacement bends the terrain gently (a slope of the warp well under 1) instead of folding fine detail.
 */
const WARP_FREQUENCY = 2;
/** Floors from this altitude carry ridged noise; it fades in over `RIDGE_BLEND_METRES`. */
const RIDGED_FROM_METRES = 500;
const RIDGE_BLEND_METRES = 300;
/** The most of its band's span the detail may move a pixel, before the headroom limit. */
const SPAN_SHARE = 0.35;
const LACUNARITY = 2.1;
const PERSISTENCE = 0.5;
/** Land is never lower than this, in metres. */
const MIN_LAND = 1;
const DEG = Math.PI / 180;

/** The planet's circumference in km. */
const CIRCUMFERENCE_KM = kmPerDegree() * 360;

/**
 * Noise frequency (radians⁻¹) of an octave that repeats every `wavelengthKm` on the surface: an octave is
 * sin(f · c) of a unit-sphere coordinate c, and along a great circle c sweeps one radian of phase per radian of
 * arc, so its period is 2π/f radians = C/f km (C = circumference), hence f = C / wavelength.
 */
function frequencyOf(wavelengthKm: number): number {
  return CIRCUMFERENCE_KM / wavelengthKm;
}

/**
 * The detail's octave frequencies (radians⁻¹): the first repeats every `maxKm`, each next one `LACUNARITY` times
 * finer, and the last still repeats no more often than every `minKm` (always at least one octave).
 */
export function octaveFrequencies(minKm: number, maxKm: number): number[] {
  const count =
    maxKm > minKm ? 1 + Math.floor(Math.log(maxKm / minKm) / Math.log(LACUNARITY) + 1e-9) : 1;
  return Array.from({ length: count }, (_, k) => frequencyOf(maxKm) * LACUNARITY ** k);
}

/** The noise configuration of the detail: one octave per `octaveFrequencies` entry. The only place it is built. */
export function detailNoiseConfig(
  seed: number,
  minKm: number,
  maxKm: number
): ReturnType<typeof buildNoiseConfig> {
  const frequencies = octaveFrequencies(minKm, maxKm);
  return buildNoiseConfig(seed, frequencies.length, frequencies[0]!, LACUNARITY, PERSISTENCE);
}

/** Detail in [-1, 1] at the point held in `scratch`: fractal below the ridged altitude, ridged above, blended. */
function detailAt(
  scratch: Float64Array,
  floor: number,
  config: ReturnType<typeof buildNoiseConfig>
): number {
  const ridge = Math.min(1, Math.max(0, (floor - RIDGED_FROM_METRES) / RIDGE_BLEND_METRES));
  let value = 0;
  if (ridge < 1) value += (1 - ridge) * fractalNoise(scratch, 0, config);
  if (ridge > 0) value += ridge * (2 * ridgedNoise(scratch, 0, config) - 1);
  return value;
}

/**
 * Add spherical relief detail to the land of `grid` in place, never moving a pixel out of its band in `bands`. Sea
 * is untouched. The detail's octaves run from `maxWavelengthKm` down to (not below) `minWavelengthKm`.
 */
export function addSphereDetail(
  grid: HeightGrid,
  bands: BandLimits,
  opts: { seed: number; minWavelengthKm: number; maxWavelengthKm: number }
): void {
  const { width, height, metres } = grid;
  if (
    !(opts.minWavelengthKm > 0) ||
    !Number.isFinite(opts.minWavelengthKm) ||
    !Number.isFinite(opts.maxWavelengthKm)
  ) {
    throw new RangeError("Detail wavelengths must be positive and finite");
  }
  const detail = detailNoiseConfig(opts.seed, opts.minWavelengthKm, opts.maxWavelengthKm);
  const warps = [1, 2, 3].map((k) =>
    buildNoiseConfig(opts.seed + k * 7919, WARP_OCTAVES, WARP_FREQUENCY, LACUNARITY, PERSISTENCE)
  );
  const cosLng = new Float64Array(width);
  const sinLng = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    const lng = (-180 + ((x + 0.5) * 360) / width) * DEG;
    cosLng[x] = Math.cos(lng);
    sinLng[x] = Math.sin(lng);
  }
  const scratch = new Float64Array(3);
  for (let y = 0; y < height; y++) {
    const lat = (90 - ((y + 0.5) * 180) / height) * DEG;
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const limits = bandLimitsAt(bands, i);
      if (limits === null) continue;
      const { floor, ceiling } = limits;
      const h = metres[i]!;
      const amplitude = Math.min(
        SPAN_SHARE * (ceiling - floor),
        Math.max(0, Math.min(h - floor, ceiling - h))
      );
      if (amplitude <= 0) continue;
      const px = cosLat * cosLng[x]!;
      const py = cosLat * sinLng[x]!;
      scratch[0] = px;
      scratch[1] = py;
      scratch[2] = sinLat;
      const wx = fractalNoise(scratch, 0, warps[0]!);
      const wy = fractalNoise(scratch, 0, warps[1]!);
      const wz = fractalNoise(scratch, 0, warps[2]!);
      scratch[0] = px + WARP * wx;
      scratch[1] = py + WARP * wy;
      scratch[2] = sinLat + WARP * wz;
      metres[i] = Math.max(MIN_LAND, h + amplitude * detailAt(scratch, floor, detail));
    }
  }
}
