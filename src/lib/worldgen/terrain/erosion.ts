/**
 * Erosion for terrain synthesis: an implicit stream-power solver on the D8 flow graph, a thermal pass, and a pull
 * back toward each band's limits.
 *
 * Each iteration rebuilds the flow graph, solves the stream-power equation implicitly (Braun and Willett's scheme with
 * n = 1: one pass down the receiver-first stack, O(n), stable for any step), caps slopes at the angle of repose, and
 * then nudges every land pixel toward its band. The pull is a weight that rises over the iterations, in place of a hard
 * clamp each time (which would terrace every band floor); the driver clamps once at the end. Sea is base level and
 * never changes, nor does an outlet (lake or listed basin).
 */
import type { BandLimits, HeightGrid } from "~/lib/worldgen/relief";
import { landFloor, levelAt } from "./band-field";
import type { Channels } from "./channels";
import { buildFlow, createFlowWorkspace, type FlowGraph } from "./flow";

export interface ErosionParams {
  /** Iterations of the whole stream-power, thermal and pull cycle. */
  iterations: number;
  /** K of the stream-power law, per metre^(2·areaExponent) of drainage area, per unit time step. */
  erodibility: number;
  /** m in `area^m`: how strongly drainage area deepens the incision. */
  areaExponent: number;
  /** The steepest a pixel may fall to its receiver, as rise over run. */
  maxSlope: number;
  /** Drainage area on a drawn channel is multiplied by this, so rivers incise first and valleys grow around them. */
  channelAreaBoost: number;
}

/** Starting values; Task 8 tunes them against the realm maps. */
export const DEFAULT_EROSION: ErosionParams = {
  iterations: 40,
  erodibility: 0.01,
  areaExponent: 0.5,
  maxSlope: 0.35,
  channelAreaBoost: 50,
};

/** The band pull's weight at iteration `t` of `iterations`: 0.2 rising to 1. A lone iteration takes the full pull. */
function pullWeight(t: number, iterations: number): number {
  return iterations === 1 ? 1 : 0.2 + (0.8 * t) / (iterations - 1);
}

/** Whether pixel `i` is one erosion may move: land, not an outlet, and draining somewhere. */
function movable(bands: BandLimits, outlet: Uint8Array, flow: FlowGraph, i: number): boolean {
  return flow.distance[i]! > 0 && outlet[i] !== 1 && levelAt(bands, i) !== 0;
}

/** Multiplies the drainage area on every channel pixel by `boost`. */
function boostChannels(area: Float32Array, channels: Channels | null, boost: number): void {
  if (channels === null) return;
  for (let i = 0; i < area.length; i++) if (channels.mask[i]) area[i]! *= boost;
}

/** Implicit stream power, walking the stack from base level up so each receiver is already updated. */
function streamPower(
  metres: Float32Array,
  bands: BandLimits,
  outlet: Uint8Array,
  flow: FlowGraph,
  params: ErosionParams
): void {
  const { receiver, distance, area, stack } = flow;
  const { erodibility, areaExponent } = params;
  const useSqrt = areaExponent === 0.5;
  for (let k = 0; k < stack.length; k++) {
    const i = stack[k]!;
    if (!movable(bands, outlet, flow, i)) continue;
    const a = area[i]!;
    const f = (erodibility * (useSqrt ? Math.sqrt(a) : Math.pow(a, areaExponent))) / distance[i]!;
    metres[i] = (metres[i]! + f * metres[receiver[i]!]!) / (1 + f);
  }
}

/** Thermal pass: a pixel steeper than `maxSlope` to its receiver is lowered to that slope; nothing is raised. */
function thermal(
  metres: Float32Array,
  bands: BandLimits,
  outlet: Uint8Array,
  flow: FlowGraph,
  maxSlope: number
): void {
  const { receiver, distance, stack } = flow;
  for (let k = 0; k < stack.length; k++) {
    const i = stack[k]!;
    if (!movable(bands, outlet, flow, i)) continue;
    const steepest = metres[receiver[i]!]! + maxSlope * distance[i]!;
    if (metres[i]! > steepest) metres[i] = steepest;
  }
}

/** Moves each land pixel (not an outlet) a share `weight` of the way into its band. */
function bandPull(
  metres: Float32Array,
  bands: BandLimits,
  outlet: Uint8Array,
  weight: number
): void {
  for (let i = 0; i < metres.length; i++) {
    const level = levelAt(bands, i);
    if (level === 0 || outlet[i] === 1) continue;
    const zone = bands.zones[level - 1]!;
    const h = metres[i]!;
    const inside = Math.min(Math.max(h, landFloor(zone.min)), zone.max);
    metres[i] = h + weight * (inside - h);
  }
}

/**
 * Erodes `grid` in place. `outlet` marks base-level pixels besides the sea (lakes, listed basins); `channels`, when
 * given, boosts the drainage area on drawn rivers. Heights may leave their bands between iterations and a little at
 * the end: the caller clamps once afterwards.
 */
export function erode(
  grid: HeightGrid,
  bands: BandLimits,
  outlet: Uint8Array,
  channels: Channels | null,
  params: ErosionParams
): void {
  const ws = createFlowWorkspace(grid.width * grid.height);
  for (let t = 0; t < params.iterations; t++) {
    const flow = buildFlow(grid, outlet, ws);
    boostChannels(flow.area, channels, params.channelAreaBoost);
    streamPower(grid.metres, bands, outlet, flow, params);
    thermal(grid.metres, bands, outlet, flow, params.maxSlope);
    bandPull(grid.metres, bands, outlet, pullWeight(t, params.iterations));
  }
}
