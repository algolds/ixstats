/**
 * UPG v2: twelve months of temperature and rain for any cell.
 *
 * `traceClimate` follows the air from eight compass directions once per world. `monthsAt` then mixes those traces by
 * the winds and rain belts of each month, which move north and south with the sun. Nothing here is stored per month:
 * a cell's year is worked out when it is asked for. The rules know latitude, height and where the sea lies, never a
 * longitude or a place; their constants are fitted to the real Earth (earth-climate.test.ts holds the marks).
 */

import { CLIMATE_CONSTANTS } from "./config";
import { cellLat, cellLng, lngDelta } from "./mesh";
import type { WorldGraph } from "./types";

export interface ClimateSettings {
  temperatureOffset: number;
  precipitationScale: number;
}

/** What the air met on its way to each land cell from one direction; all 0 at sea. */
interface UpwindTrace {
  /** km of land crossed, counted less the more sea the air has crossed since (it takes up water again) */
  landKm: Float32Array;
  /** Rain shadow: height of upwind ground above this cell (m), fading with distance and with sea crossed since */
  barrier: Float32Array;
  /** Height of the nearest cell upwind (m), 0 for sea */
  upwindH: Float32Array;
}

/** What a cell's months are worked out from: the eight wind traces and each land cell's traced height. */
export interface ClimateInputs {
  /** By where the air comes from: 0 = east, then every 45° counter-clockwise (2 = north, 4 = west, 6 = south) */
  readonly traces: readonly UpwindTrace[];
  readonly heights: Float32Array;
}

const TRACE = {
  /** Cells followed upwind: about 4,500 km on the default mesh, past which the air is dry anyway */
  steps: 50,
  /** Sea crossing (km) after which dry air is about two thirds of the way back to sea air */
  pickupKm: 500,
  /** Share of the land behind it that a sea leaves; below this the trace stops */
  minShare: 0.05,
  /** km over which a mountain range's shadow fades */
  shadowKm: 1500,
} as const;

/** Temperatures in °C, rain in mm a month, distances in km, latitudes and shifts in degrees. */
const MONTHLY = {
  // Temperature
  /** Half the yearly range just outside the equator, where it sets in, and its growth per degree of latitude inland */
  swingBase: 1.5,
  /** On the equator itself the sun is overhead twice a year, so no half of the year is the warm one */
  seasonLats: [0, 5],
  swingPerDegree: 0.34,
  /** Share of that growth left where the wind comes straight off the sea */
  swingAtSea: 0.24,
  /** Land crossed by the westerlies before the air is mostly continental */
  inlandKm: 1700,
  /** Months the sea's warmest and coldest months run behind the land's */
  seaLag: 0.8,
  /** Winter air drains off a cold continent along its eastern side: extra cold there in midwinter */
  eastWinterCold: 7.5,
  /** Latitudes between which it sets in: the tropics have no cold air to send */
  eastColdLats: [12, 27],
  /** In the westerlies, sea air keeps the year warmer and continental air colder; the latitudes where this sets in */
  seaWarmth: 5.6,
  inlandCold: 1.7,
  westerlyLats: [30, 55],
  /** Latitudes between which the sea's warmth is lost under sea ice */
  seaIceLats: [60, 80],
  /** Cloudless land under the dry belt heats up */
  clearSkyHeat: 7,
  clearSkyLat: 22,
  clearSkyWidth: 14,

  // The tropical belt
  /** How far the belt follows the sun over sea, and over a large mass of land on the sun's side */
  beltShiftSea: 8.7,
  beltShiftLand: 12,
  /** Land on the side the sun is on that draws the belt most of the way */
  beltPullKm: 4400,
  beltRain: 220,
  beltWidth: 11.8,
  /** Degrees over which air from beyond the equator takes over from the trades as the belt passes a place */
  crossingEdge: 8,
  /** Latitudes between which the earth's turning takes hold: it bends that air into a monsoon off the western sea,
   * and sets up the sinking air and ocean highs of the dry belt, which tell a continent's two sides apart */
  turningLats: [0, 10],

  // The dry belt: air sinks poleward of the tropical belt, except over the eastern side of a continent
  dryLat: 28,
  dryShift: 7.4,
  dryWidth: 10.8,
  dryStrength: 0.74,

  // Storms of the westerlies
  stormLat: 53.7,
  stormShift: 4.3,
  stormWidth: 17.7,
  stormRain: 124,
  /** Stronger in midwinter and weaker in midsummer by this share */
  stormWinter: 0.15,
  /** Share of their water drawn from the warm side rather than from the west */
  stormWarmShare: 0.4,

  // Humid eastern sides: air round the subtropical ocean high flows poleward off warm sea
  eastLat: 29.2,
  eastShift: 3,
  eastWidth: 8.8,
  eastRain: 114,
  /** Share of the summer rain that still falls in midwinter */
  eastWinterShare: 0.12,
  /** Keeps an island, with sea close on both sides, from having an eastern and a western side (km) */
  twoSidesKm: 500,

  // What every rain-bearing wind meets
  /** Showers and drizzle outside every belt */
  baseRain: 2.4,
  /** Extra rain where the wind has just crossed the coast, and how far in it reaches */
  coastRain: 1.1,
  coastKm: 600,
  /** Land over which rain drops to about a third: outside the tropics, and in them, where forests return water */
  dryingKm: 3000,
  dryingTropicsKm: 5900,
  dryingTropicsWidth: 18,
  /** Height of a range that cuts the rain behind it to about a third, past a first height the air clears freely */
  shadowHeight: 1500,
  shadowFree: 300,
  /** A climb of this much (m) wrings out more rain, up to a most; a full climb doubles the rain */
  liftFrom: 150,
  liftFull: 1500,
  liftMost: 1.2,
  /** The wettest years level off: from the first sum (mm a year) on, toward the second, which none passes */
  yearLevelsFrom: 3000,
  yearMost: 5000,
  /** Warmer air holds more water: growth of rain per °C, from 14 °C */
  rainPerDegree: 0.017,
  /** Change of rain on a coast with a full warm or cold current */
  warmCurrentRain: 0.3,
  coldCurrentRain: 0.4,
} as const;

// Traces

/** The neighbour most nearly in one direction from each cell (-1 when none is), and how far it is (km). */
interface UpwindSteps {
  next: Int32Array;
  km: Float32Array;
}

/** Steps by direction, per mesh: they depend on the geometry alone, so graphs on one cached mesh share them. */
const upwindSteps = new WeakMap<Float64Array, UpwindSteps[]>();

function stepsOf(graph: WorldGraph): UpwindSteps[] {
  const { p } = graph.cells;
  let steps = upwindSteps.get(p);
  if (!steps) {
    steps = Array.from({ length: 8 }, (_, direction) => findSteps(graph, direction));
    upwindSteps.set(p, steps);
  }
  return steps;
}

function findSteps(graph: WorldGraph, direction: number): UpwindSteps {
  const { n, neighbors } = graph.cells;
  const next = new Int32Array(n).fill(-1);
  const km = new Float32Array(n);
  const ux = Math.cos((direction * Math.PI) / 4);
  const uy = Math.sin((direction * Math.PI) / 4);
  for (let cell = 0; cell < n; cell++) {
    const lng = cellLng(graph, cell);
    const lat = cellLat(graph, cell);
    const cosLat = Math.cos((lat * Math.PI) / 180);
    let best = 0;
    for (const nb of neighbors[cell]!) {
      const dx = lngDelta(lng, cellLng(graph, nb)) * cosLat;
      const dy = cellLat(graph, nb) - lat;
      const along = dx * ux + dy * uy;
      // Only a neighbour in the asked half of the compass can win, so most need no square root
      if (!(along > 0)) continue;
      const length = Math.hypot(dx, dy);
      if (along / length <= best) continue;
      best = along / length;
      next[cell] = nb;
      km[cell] = length * 111;
    }
  }
  return { next, km };
}

function traceUpwind(graph: WorldGraph, { next, km }: UpwindSteps): UpwindTrace {
  const { n, h, isLand } = graph.cells;
  const trace: UpwindTrace = {
    landKm: new Float32Array(n),
    barrier: new Float32Array(n),
    upwindH: new Float32Array(n),
  };
  for (let cell = 0; cell < n; cell++) {
    if (!isLand[cell]) continue;
    let at = cell;
    let travelled = 0;
    let land = 0;
    let barrier = 0;
    // How much of the air's past before this point still shows at the cell
    let share = 1;
    for (let step = 0; step < TRACE.steps && share > TRACE.minShare; step++) {
      const nb = next[at]!;
      if (nb < 0) break;
      const length = km[at]!;
      travelled += length;
      if (step === 0) trace.upwindH[cell] = Math.max(0, h[nb]!);
      if (isLand[nb]) {
        land += share * length;
        const shadow = share * (h[nb]! - h[cell]!) * Math.exp(-travelled / TRACE.shadowKm);
        barrier = Math.max(barrier, shadow);
      } else {
        share *= Math.exp(-length / TRACE.pickupKm);
      }
      at = nb;
    }
    trace.landKm[cell] = land;
    trace.barrier[cell] = barrier;
  }
  return trace;
}

/** Traces the winds and writes the currents to `cells.oceanCurrentInfluence`. Runs before depressions are filled. */
export function traceClimate(graph: WorldGraph): ClimateInputs {
  computeOceanCurrents(graph);
  return {
    traces: stepsOf(graph).map((steps) => traceUpwind(graph, steps)),
    heights: graph.cells.h.slice(),
  };
}

// Ocean currents

const COAST_CURRENT_DECAY = [1.0, 0.65, 0.35, 0.15] as const;

/** Latitudes with a warm current along eastern coasts and a cold one along western coasts. */
const hasCurrents = (absLat: number): boolean => absLat >= 15 && absLat <= 55;

/** The current along a shore cell (°C): warm with the sea only to its east, cold only to its west, else none. */
function shoreCurrent(graph: WorldGraph, cell: number): number {
  const { neighbors, isLand } = graph.cells;
  if (!hasCurrents(Math.abs(cellLat(graph, cell)))) return 0;
  const lng = cellLng(graph, cell);
  let oceanEast = false;
  let oceanWest = false;
  for (const nb of neighbors[cell]!) {
    if (isLand[nb]) continue;
    const d = lngDelta(lng, cellLng(graph, nb));
    if (d > 0) oceanEast = true;
    if (d < 0) oceanWest = true;
  }
  if (oceanEast === oceanWest) return 0;
  return oceanEast ? CLIMATE_CONSTANTS.warmCurrentBoost : CLIMATE_CONSTANTS.coldCurrentReduction;
}

function computeOceanCurrents(graph: WorldGraph): void {
  const { cells } = graph;
  const n = cells.n;
  cells.oceanCurrentInfluence.fill(0);

  // Pass 1: the shoreline cells (coastDist === 0)
  const hop = new Int8Array(n).fill(-1);
  let frontier = new Int32Array(n);
  let frontierLen = 0;
  for (let i = 0; i < n; i++) {
    if (!cells.isLand[i] || cells.coastDist[i]! !== 0) continue;
    const current = shoreCurrent(graph, i);
    if (current === 0) continue;
    cells.oceanCurrentInfluence[i] = current;
    hop[i] = 0;
    frontier[frontierLen++] = i;
  }

  // Pass 2: propagate coastal current influence inland across coastDist 1..3 using flat typed arrays.
  if (frontierLen === 0) return;
  const sum = new Float32Array(n);
  const cnt = new Uint8Array(n);
  let nextFrontier = new Int32Array(n);

  for (let step = 1; step < COAST_CURRENT_DECAY.length && frontierLen > 0; step++) {
    const ratio = COAST_CURRENT_DECAY[step]! / COAST_CURRENT_DECAY[step - 1]!;
    let nextLen = 0;
    for (let f = 0; f < frontierLen; f++) {
      const src = frontier[f]!;
      const val = cells.oceanCurrentInfluence[src]!;
      for (const nb of cells.neighbors[src]!) {
        if (!cells.isLand[nb] || hop[nb] !== -1 || cells.coastDist[nb]! > 3) continue;
        if (!hasCurrents(Math.abs(cellLat(graph, nb)))) continue;
        if (cnt[nb] === 0) nextFrontier[nextLen++] = nb;
        sum[nb] += val;
        cnt[nb]++;
      }
    }
    for (let k = 0; k < nextLen; k++) {
      const cell = nextFrontier[k]!;
      const inf = (sum[cell]! / cnt[cell]!) * ratio;
      cells.oceanCurrentInfluence[cell] = inf;
      hop[cell] = step;
      sum[cell] = 0;
      cnt[cell] = 0;
    }
    const tmp = frontier;
    frontier = nextFrontier;
    nextFrontier = tmp;
    frontierLen = nextLen;
  }
}

// One cell's year

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));
/** 0 up to the first latitude, 1 from the second. */
const ramp = (lat: number, between: readonly [number, number]): number =>
  clamp01((lat - between[0]) / (between[1] - between[0]));
/** 1 at 0, falling to about a third at `width`. */
const bell = (x: number, width: number): number => Math.exp(-((x / width) ** 2));

/**
 * What does not change through a cell's year. One record and two arrays, refilled on every read: a whole world is
 * read for every preview.
 */
const place = {
  absLat: 0,
  /** 0 on the equator, 1 where the earth's turning steers the winds */
  turned: 0,
  /** Mean of the year before the east side's winter cold, and half its range */
  mean: 0,
  swing: 0,
  /** 0 where the westerlies come off the sea, toward 1 deep inland */
  inland: 0,
  /** 1 on a continent's eastern coast, 0 in its middle, on its western side, at sea and on the equator */
  eastness: 0,
  /** How far the belt moves this way in summer, and away in winter */
  beltShiftSummer: 0,
  beltShiftWinter: 0,
  /** The current's factor on rain */
  currentRain: 1,
  // Water the winds bring, 1 for sea air over flat ground
  trades: 0,
  /** Air from beyond the equator, which the belt has drawn over the cell */
  crossing: 0,
  westerlies: 0,
  warmSide: 0,
};
type Place = typeof place;
/** By direction, as `ClimateInputs.traces` but mirrored in the south: 2 is always poleward, 6 equatorward. */
const water = new Float64Array(8);
const landKm = new Float64Array(8);

/** Water the wind from one direction still holds, and drops, at `cell`. */
function waterFrom(trace: UpwindTrace, cell: number, height: number, dryingKm: number): number {
  const crossed = trace.landKm[cell]!;
  const lift = height - trace.upwindH[cell]!;
  return (
    (1 + MONTHLY.coastRain * Math.exp(-crossed / MONTHLY.coastKm)) *
    Math.exp(-crossed / dryingKm) *
    Math.exp(-Math.max(0, trace.barrier[cell]! - MONTHLY.shadowFree) / MONTHLY.shadowHeight) *
    (lift > MONTHLY.liftFrom ? 1 + Math.min(MONTHLY.liftMost, lift / MONTHLY.liftFull) : 1)
  );
}

function currentRain(current: number): number {
  return current > 0
    ? 1 + (MONTHLY.warmCurrentRain * current) / CLIMATE_CONSTANTS.warmCurrentBoost
    : 1 - (MONTHLY.coldCurrentRain * current) / CLIMATE_CONSTANTS.coldCurrentReduction;
}

/** The year's mean at sea level by latitude (°C): 28 at the equator, 13 at 45°, -30 at the poles. */
function zonalTemperature(absLat: number): number {
  return (
    CLIMATE_CONSTANTS.equatorialTemp - CLIMATE_CONSTANTS.latitudeTempCurvature * absLat * absLat
  );
}

/** How far the belt follows the sun toward a side with this much land. */
function beltShift(sunwardKm: number): number {
  const pull = 1 - Math.exp(-sunwardKm / MONTHLY.beltPullKm);
  return MONTHLY.beltShiftSea + (MONTHLY.beltShiftLand - MONTHLY.beltShiftSea) * pull;
}

function readTemperature(height: number, current: number, offset: number): void {
  const { absLat, inland, eastness } = place;
  const lapse = (height / 1000) * CLIMATE_CONSTANTS.lapseRatePerKm;
  const seaWarmth = MONTHLY.seaWarmth * (1 - inland) * (1 - ramp(absLat, MONTHLY.seaIceLats));
  const clearSky =
    MONTHLY.clearSkyHeat *
    inland *
    (1 - eastness) *
    bell(absLat - MONTHLY.clearSkyLat, MONTHLY.clearSkyWidth);
  place.mean =
    zonalTemperature(absLat) +
    offset -
    lapse +
    current +
    ramp(absLat, MONTHLY.westerlyLats) * (seaWarmth - MONTHLY.inlandCold * inland) +
    clearSky;
  place.swing =
    MONTHLY.swingBase * ramp(absLat, MONTHLY.seasonLats) +
    MONTHLY.swingPerDegree * absLat * (MONTHLY.swingAtSea + (1 - MONTHLY.swingAtSea) * inland);
}

function readPlace(
  graph: WorldGraph,
  { traces, heights }: ClimateInputs,
  offset: number,
  cell: number
): Place {
  const lat = cellLat(graph, cell);
  const absLat = Math.abs(lat);
  const height = Math.max(0, heights[cell]!);
  const dryingKm =
    MONTHLY.dryingKm +
    (MONTHLY.dryingTropicsKm - MONTHLY.dryingKm) * bell(absLat, MONTHLY.dryingTropicsWidth);
  for (let direction = 0; direction < 8; direction++) {
    const trace = traces[lat >= 0 ? direction : (8 - direction) % 8]!;
    landKm[direction] = trace.landKm[cell]!;
    water[direction] = waterFrom(trace, cell, height, dryingKm);
  }
  place.absLat = absLat;
  place.trades = (water[0]! + water[1]!) / 2;
  const turned = ramp(absLat, MONTHLY.turningLats);
  place.turned = turned;
  const monsoon = (water[5]! + water[6]! + water[7]!) / 3;
  place.crossing = ((water[0]! + water[7]!) / 2) * (1 - turned) + monsoon * turned;
  place.westerlies = (water[3]! + water[4]! + water[5]!) / 3;
  place.warmSide = (water[6]! + water[7]!) / 2;

  const westKm = landKm[4]!;
  const eastKm = Math.min(landKm[0]!, landKm[7]!);
  place.eastness = turned * Math.max(0, (westKm - eastKm) / (westKm + eastKm + MONTHLY.twoSidesKm));
  place.inland = 1 - Math.exp(-(landKm[3]! + westKm + landKm[5]!) / 3 / MONTHLY.inlandKm);
  place.beltShiftSummer = beltShift(landKm[2]!);
  place.beltShiftWinter = beltShift(landKm[6]!);

  const current = graph.cells.oceanCurrentInfluence[cell]!;
  place.currentRain = currentRain(current);
  readTemperature(height, current, offset);
  return place;
}

/** Rain of one month (mm); `sun` is 1 in midsummer and -1 in midwinter. */
function rainOf(at: Place, sun: number, temp: number): number {
  const { absLat, turned, eastness } = at;
  // The tropical belt, fed by the trades, and by air from beyond the equator where the belt lies poleward of the cell
  const pastBelt = absLat - sun * (sun > 0 ? at.beltShiftSummer : at.beltShiftWinter);
  const crossed = clamp01(0.5 - pastBelt / MONTHLY.crossingEdge);
  const belt =
    MONTHLY.beltRain *
    bell(pastBelt, MONTHLY.beltWidth) *
    (at.trades + (at.crossing - at.trades) * crossed);
  const storms =
    MONTHLY.stormRain *
    (1 - MONTHLY.stormWinter * sun) *
    bell(absLat - MONTHLY.stormLat - MONTHLY.stormShift * sun, MONTHLY.stormWidth) *
    (at.westerlies + (at.warmSide - at.westerlies) * MONTHLY.stormWarmShare);
  const sinking =
    MONTHLY.dryStrength *
    turned *
    (1 - eastness) *
    bell(absLat - MONTHLY.dryLat - MONTHLY.dryShift * sun, MONTHLY.dryWidth);
  const eastSeason = MONTHLY.eastWinterShare + ((1 - MONTHLY.eastWinterShare) * (1 + sun)) / 2;
  const eastSide =
    MONTHLY.eastRain *
    eastness *
    bell(absLat - MONTHLY.eastLat - MONTHLY.eastShift * sun, MONTHLY.eastWidth) *
    eastSeason *
    at.warmSide;
  const rain = (MONTHLY.baseRain * at.westerlies + belt + storms) * (1 - sinking) + eastSide;
  return rain * at.currentRain * Math.exp(MONTHLY.rainPerDegree * (temp - 14));
}

/** The factor that brings a year of `sum` mm under the most a year can bring; 1 for all but the wettest. */
function yearLimit(sum: number): number {
  const over = sum - MONTHLY.yearLevelsFrom;
  if (over <= 0) return 1;
  const room = MONTHLY.yearMost - MONTHLY.yearLevelsFrom;
  return (MONTHLY.yearLevelsFrom + room * (1 - Math.exp(-over / room))) / sum;
}

/** Writes January to December into `temps` (°C) and `rains` (mm). Allocates nothing. */
export function monthsAt(
  graph: WorldGraph,
  inputs: ClimateInputs,
  settings: ClimateSettings,
  cell: number,
  temps: Float64Array,
  rains: Float64Array
): void {
  const at = readPlace(graph, inputs, settings.temperatureOffset, cell);
  const hemisphere = cellLat(graph, cell) < 0 ? -1 : 1;
  const winterCold =
    MONTHLY.eastWinterCold * at.eastness * at.inland * ramp(at.absLat, MONTHLY.eastColdLats);
  const lag = MONTHLY.seaLag * (1 - at.inland);
  let year = 0;
  for (let month = 0; month < 12; month++) {
    // Land is warmest in mid-July (month 6); the rain belts run half a month behind it
    const heat = hemisphere * Math.cos((2 * Math.PI * (month - 6 - lag)) / 12);
    const sun = hemisphere * Math.cos((2 * Math.PI * (month - 6.5)) / 12);
    const temp = at.mean + at.swing * heat + winterCold * Math.min(0, heat);
    temps[month] = temp;
    rains[month] = rainOf(at, sun, temp) * settings.precipitationScale;
    year += rains[month]!;
  }
  // One factor for the whole year, so the wet season keeps its shape
  const limit = yearLimit(year);
  for (let month = 0; month < 12; month++) rains[month]! *= limit;
}
