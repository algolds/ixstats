/**
 * The coarse-to-fine driver of terrain synthesis: every pure piece composed into one run.
 *
 * The coarse stage shapes the whole world cheaply (base field, sphere detail, carved rivers, filled depressions and
 * most of the erosion). The fine stage upsamples that, adds the small-scale detail, carves the rivers again at the
 * finer resolution and erodes a few more iterations. The finish stage clamps hard to the bands, fills the pits the band
 * pull left, and measures. Constraint priority is bands, then coast, then rivers: a river drawn uphill is a listed
 * conflict, and an enclosed lowland that cannot drain inside its band is a listed basin.
 */
import type { BandLimits, HeightGrid } from "~/lib/worldgen/relief";
import { bandBaseField, clampToBands, levelAt } from "./band-field";
import {
  carveChannels,
  traceRivers,
  type Channels,
  type RiverConflict,
  type RiverLine,
} from "./channels";
import { fillDepressions, type Basin } from "./depressions";
import { DEFAULT_EROSION, erode } from "./erosion";
import { measureTerrain, type TerrainQuality } from "./quality";
import { addSphereDetail } from "./sphere-detail";

export interface SynthesisInput {
  /** The bands rasterized at `width` (a `width` × `width / 2` zone grid). */
  bandsAt: (width: number) => BandLimits;
  rivers: readonly RiverLine[];
  /** Lake pixels at `width`: 1 on every pixel that is base level besides the sea. */
  lakes: (width: number) => Uint8Array;
  seed: number;
}

export interface SynthesisResult {
  grid: HeightGrid;
  quality: TerrainQuality;
  conflicts: RiverConflict[];
  basins: Basin[];
  /** Milliseconds per stage and step. */
  timings: Record<string, number>;
}

export interface SynthesisOptions {
  coarseWidth?: number;
  fineWidth?: number;
  coarseIterations?: number;
  fineIterations?: number;
  onProgress?: (stage: string, fraction: number) => void;
}

/** Wavelength ranges of the sphere detail at each stage, in km. */
const COARSE_DETAIL = { minWavelengthKm: 40, maxWavelengthKm: 400 };
const FINE_DETAIL = { minWavelengthKm: 10, maxWavelengthKm: 40 };

const DEFAULT_COARSE_WIDTH = 2048;
const DEFAULT_FINE_WIDTH = 8192;
const DEFAULT_COARSE_ITERATIONS = 40;
const DEFAULT_FINE_ITERATIONS = 6;

/** Runs `step`, adding the milliseconds it took to `timings[name]`. */
function timed<T>(timings: Record<string, number>, name: string, step: () => T): T {
  const start = performance.now();
  const result = step();
  timings[name] = (timings[name] ?? 0) + performance.now() - start;
  return result;
}

/** 1 on the sea (no band) and on every lake pixel that is land: the base level of a stage. */
function baseLevel(bands: BandLimits, lakes: Uint8Array): Uint8Array {
  const outlet = new Uint8Array(lakes.length);
  for (let i = 0; i < outlet.length; i++) {
    if (levelAt(bands, i) === 0 || lakes[i] === 1) outlet[i] = 1;
  }
  return outlet;
}

/** The value of `src` at (sx, sy) in source pixels, bilinear, x wrapping round the world and y clamped at the poles. */
function sampleBilinear(src: HeightGrid, sx: number, sy: number): number {
  const { width: w, height: h, metres } = src;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const xa = ((x0 % w) + w) % w;
  const xb = (xa + 1) % w;
  const ya = Math.min(Math.max(y0, 0), h - 1);
  const yb = Math.min(Math.max(y0 + 1, 0), h - 1);
  const top = metres[ya * w + xa]! * (1 - fx) + metres[ya * w + xb]! * fx;
  const bottom = metres[yb * w + xa]! * (1 - fx) + metres[yb * w + xb]! * fx;
  return top * (1 - fy) + bottom * fy;
}

/** `src` resampled to `width` × `width / 2`, bilinear, x wrapping and y clamped. */
function upsample(src: HeightGrid, width: number): HeightGrid {
  const height = width / 2;
  const scale = src.width / width;
  const metres = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const sy = (y + 0.5) * scale - 0.5;
    for (let x = 0; x < width; x++)
      metres[y * width + x] = sampleBilinear(src, (x + 0.5) * scale - 0.5, sy);
  }
  return { width, height, metres };
}

/** Sets the sea of `grid` to 0 (bilinear blending leaves fractions at the coast) and clamps the land into its bands. */
function settleOnBands(grid: HeightGrid, bands: BandLimits): void {
  for (let i = 0; i < grid.metres.length; i++) if (levelAt(bands, i) === 0) grid.metres[i] = 0;
  clampToBands(bands, grid.metres);
}

/**
 * The fine stage's outlets: its own sea and lakes (`base`) plus the basin outlets of the coarse stage, its outlet mask
 * less its own sea and lakes, nearest-upsampled. The coarse sea and lakes are not carried: their coast is the coarse one.
 */
function carryBasins(coarse: Stage, base: Uint8Array, width: number): Uint8Array {
  const coarseWidth = coarse.grid.width;
  const scale = coarseWidth / width;
  const carried = base.slice();
  for (let y = 0; y < width / 2; y++) {
    const row = Math.min(Math.floor(y * scale), coarseWidth / 2 - 1) * coarseWidth;
    for (let x = 0; x < width; x++) {
      const at = row + Math.min(Math.floor(x * scale), coarseWidth - 1);
      if (coarse.outlet[at] === 1 && coarse.base[at] === 0) carried[y * width + x] = 1;
    }
  }
  return carried;
}

interface Stage {
  grid: HeightGrid;
  bands: BandLimits;
  /** The sea and the lakes. */
  base: Uint8Array;
  /** `base` and, after a fill, the outlet pixel of every basin. */
  outlet: Uint8Array;
  channels: Channels;
}

/** Traces and carves the rivers on `grid`. */
function carveRivers(input: SynthesisInput, grid: HeightGrid, bands: BandLimits): Channels {
  const channels = traceRivers(input.rivers, bands, grid.width);
  carveChannels(grid, bands, channels);
  return channels;
}

/** The coarse stage: base field, detail, rivers, a fill and the bulk of the erosion. */
function coarseStage(
  input: SynthesisInput,
  width: number,
  iterations: number,
  timings: Record<string, number>
): Stage {
  const bands = input.bandsAt(width);
  const grid = timed(timings, "coarse.base", () => bandBaseField(bands, width));
  timed(timings, "coarse.detail", () =>
    addSphereDetail(grid, bands, { seed: input.seed, ...COARSE_DETAIL })
  );
  const channels = timed(timings, "coarse.rivers", () => carveRivers(input, grid, bands));
  const base = baseLevel(bands, input.lakes(width));
  const outlet = base.slice();
  timed(timings, "coarse.fill", () => fillDepressions(grid, bands, outlet));
  timed(timings, "coarse.erode", () =>
    erode(grid, bands, outlet, channels, { ...DEFAULT_EROSION, iterations })
  );
  return { grid, bands, base, outlet, channels };
}

/** The fine stage: upsample the coarse grid, add detail and carve the rivers again, then a few more iterations. */
function fineStage(
  input: SynthesisInput,
  coarse: Stage,
  width: number,
  iterations: number,
  timings: Record<string, number>
): Stage {
  const bands = input.bandsAt(width);
  const grid = timed(timings, "fine.upsample", () => {
    const up = upsample(coarse.grid, width);
    settleOnBands(up, bands);
    return up;
  });
  timed(timings, "fine.detail", () =>
    addSphereDetail(grid, bands, { seed: input.seed + 1, ...FINE_DETAIL })
  );
  const channels = timed(timings, "fine.rivers", () => carveRivers(input, grid, bands));
  const base = baseLevel(bands, input.lakes(width));
  const outlet = carryBasins(coarse, base, width);
  timed(timings, "fine.erode", () =>
    erode(grid, bands, outlet, channels, { ...DEFAULT_EROSION, iterations })
  );
  return { grid, bands, base, outlet, channels };
}

/** The finish: hard clamp to the bands, one more fill (its basins are the listed ones), and the measurements. */
function finish(
  fine: Stage,
  timings: Record<string, number>
): Pick<SynthesisResult, "quality" | "basins"> {
  const { grid, bands, channels } = fine;
  const outlet = fine.base.slice();
  timed(timings, "finish.clamp", () => clampToBands(bands, grid.metres));
  const basins = timed(timings, "finish.fill", () => fillDepressions(grid, bands, outlet));
  const quality = timed(timings, "finish.measure", () =>
    measureTerrain(grid, bands, outlet, channels)
  );
  return { quality, basins };
}

/**
 * Synthesizes a height grid for hand-drawn bands, rivers and lakes. The coarse stage runs at `coarseWidth` (2048), the
 * fine stage at `fineWidth` (8192) and the result is the fine grid. `onProgress` is told the stage and the fraction of
 * the whole run done when it starts (a third per stage). Deterministic for a seed.
 */
export function synthesizeTerrain(
  input: SynthesisInput,
  opts: SynthesisOptions = {}
): SynthesisResult {
  const timings: Record<string, number> = {};
  const progress = opts.onProgress ?? ((): void => undefined);
  const coarseWidth = opts.coarseWidth ?? DEFAULT_COARSE_WIDTH;
  const fineWidth = opts.fineWidth ?? DEFAULT_FINE_WIDTH;
  progress("coarse", 0);
  const coarse = timed(timings, "coarse", () =>
    coarseStage(input, coarseWidth, opts.coarseIterations ?? DEFAULT_COARSE_ITERATIONS, timings)
  );
  progress("fine", 1 / 3);
  const fine = timed(timings, "fine", () =>
    fineStage(input, coarse, fineWidth, opts.fineIterations ?? DEFAULT_FINE_ITERATIONS, timings)
  );
  progress("finish", 2 / 3);
  const { quality, basins } = timed(timings, "finish", () => finish(fine, timings));
  progress("finish", 1);
  return { grid: fine.grid, quality, conflicts: fine.channels.conflicts, basins, timings };
}
