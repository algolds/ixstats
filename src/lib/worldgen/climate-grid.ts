/**
 * A realm's climate on a 0.5° grid: twelve months of temperature and rain for every land pixel, worked out from the
 * realm's heights by the generator's climate model. The months are the model's own; they are bent to the drawn zone
 * when they are read (climate-fit.ts). Here the drawn zones only choose the realm's warmth and rainfall, and the
 * realm's stored pair stays unless another is clearly better. Pure.
 */

import type { ZoneRule } from "./climate-rules";
import { fitMonths, stretchOf } from "./climate-fit";
import type { HeightGrid } from "./relief";
import { toXYZ } from "./v2/helpers/noise";
import {
  monthsAt,
  traceClimate,
  type ClimateInputs,
  type ClimateSettings,
} from "./v2/climate-months";
import { CLIMATE_CONSTANTS, DEFAULT_PARAMS } from "./v2/config";
import { computeCoastalDistance } from "./v2/helpers/flood-fill";
import { cellLat, cellLng, cellVectors, createMesh } from "./v2/mesh";
import type { WorldGraph } from "./v2/types";

/** 720 × 360, row 0 at 90°N, column 0 at 180°W */
export const CLIMATE_GRID = { width: 720, height: 360, values: 25 } as const;
/** Per pixel, little-endian int16: 12 temperatures (tenths of °C), 12 rains (mm), the height (m). Height -32768: sea. */
export type ClimateGrid = Int16Array;
/** The height that marks a pixel as sea. */
export const CLIMATE_SEA = -32768;
/** How far from a sea pixel the land that stands for it is looked for. */
const NEARBY = 2;
/** Nearest first, then north to south and west to east. */
const NEARBY_STEPS = Array.from({ length: (2 * NEARBY + 1) ** 2 }, (_, i) => ({
  dx: (i % (2 * NEARBY + 1)) - NEARBY,
  dy: Math.floor(i / (2 * NEARBY + 1)) - NEARBY,
})).sort((a, b) => a.dx * a.dx + a.dy * a.dy - (b.dx * b.dx + b.dy * b.dy));

/**
 * The pixels to try for a place in column `x`, row `y`, itself first, out to two away: columns wrap at 180°, and
 * there is no row past a pole.
 */
export function nearbyPixels(x: number, y: number): [x: number, y: number][] {
  const { width, height } = CLIMATE_GRID;
  return NEARBY_STEPS.filter(({ dy }) => y + dy >= 0 && y + dy < height).map(({ dx, dy }) => [
    (x + dx + width) % width,
    y + dy,
  ]);
}

/** The column and row of the pixel holding a place. */
export function climatePixelAt(lng: number, lat: number): [x: number, y: number] {
  const { width, height } = CLIMATE_GRID;
  return [
    Math.min(width - 1, Math.floor(((lng + 180) / 360) * width)),
    Math.min(height - 1, Math.floor(((90 - lat) / 180) * height)),
  ];
}

/** The zones drawn on the climate grid: per pixel 0 for none, else 1 + the index of its rule. */
export interface DrawnZones {
  grid: Uint8Array;
  rules: readonly (ZoneRule | null)[];
}

/** The mesh's height for sea, as the generator's climate tests set it. */
const SEA_FLOOR = -3000;
/** Tried nearest the model's own first, so that a tie keeps the smaller change. */
const WARMTH = [0, -3, 3, -6, 6];
const RAINFALL = [1, 0.8, 1.25, 1.6];
/** The warmth and rainfall search reads every this many land cells. */
const SAMPLE_STEP = 8;
/**
 * How much less mean stretch another pair needs before it replaces the stored one. The scores lie close round the best
 * (measured 2026-12-24: the next pairs are 0.003 to 0.004 behind on Ixnay, 0.008 on Eurth), and which land cells a run
 * samples moves those gaps by up to 0.005, so a small land edit could move every temperature by 3 °C. 0.01 is twice
 * that, and still under what a step of warmth costs on a realm that does lean one way (0.013 on Eurth, 0.05 from 0 to
 * -3 °C on Ixnay).
 */
const KEEP_MARGIN = 0.01;
/** Points tried across a pixel, each way, for land: closer together than the run's land mask. */
const LAND_SAMPLES = 6;

type LandAt = (lng: number, lat: number) => boolean;

interface Pixel {
  at: number;
  lng: number;
  lat: number;
  /** m, never below sea level */
  height: number;
}

/** The height grid's value at a place, never below sea level; 0 without one. */
function heightAt(heights: HeightGrid | null, lng: number, lat: number): number {
  if (!heights) return 0;
  const x = Math.min(heights.width - 1, Math.floor(((lng + 180) / 360) * heights.width));
  const y = Math.min(heights.height - 1, Math.floor(((90 - lat) / 180) * heights.height));
  return Math.max(0, heights.metres[y * heights.width + x]!);
}

/** Whether there is land anywhere in the pixel, not only at its centre: a small island can miss every centre. */
function holdsLand(land: LandAt, x: number, y: number): boolean {
  const { width, height } = CLIMATE_GRID;
  const offsets = Array.from({ length: LAND_SAMPLES }, (_, i) => (i + 0.5) / LAND_SAMPLES);
  return offsets.some((dy) =>
    offsets.some((dx) => land(-180 + ((x + dx) * 360) / width, 90 - ((y + dy) * 180) / height))
  );
}

function landPixels(heights: HeightGrid | null, land: LandAt): Pixel[] {
  const { width, height } = CLIMATE_GRID;
  const pixels: Pixel[] = [];
  for (let y = 0; y < height; y++) {
    const lat = 90 - ((y + 0.5) * 180) / height;
    for (let x = 0; x < width; x++) {
      const lng = -180 + ((x + 0.5) * 360) / width;
      if (!holdsLand(land, x, y)) continue;
      pixels.push({ at: y * width + x, lng, lat, height: Math.round(heightAt(heights, lng, lat)) });
    }
  }
  return pixels;
}

/** The generator's mesh with the realm's land and heights at each cell's centre. */
function realmMesh(heights: HeightGrid | null, land: LandAt): WorldGraph {
  const graph = createMesh(42, DEFAULT_PARAMS.cellCount, DEFAULT_PARAMS.lloydIterations);
  const { cells } = graph;
  for (let cell = 0; cell < cells.n; cell++) {
    const lng = cellLng(graph, cell);
    const lat = cellLat(graph, cell);
    cells.isLand[cell] = land(lng, lat) ? 1 : 0;
    cells.h[cell] = cells.isLand[cell] ? heightAt(heights, lng, lat) : SEA_FLOOR;
  }
  return graph;
}

/** Squared chord distance from a cell to a point on the unit sphere. */
function distanceTo(vectors: Float64Array, cell: number, point: readonly number[]): number {
  return (
    (vectors[cell * 3]! - point[0]!) ** 2 +
    (vectors[cell * 3 + 1]! - point[1]!) ** 2 +
    (vectors[cell * 3 + 2]! - point[2]!) ** 2
  );
}

/** The cell nearest a point, walked to from a cell already close by. */
function nearestCell(graph: WorldGraph, from: number, point: readonly number[]): number {
  const vectors = cellVectors(graph);
  let best = from;
  let least = distanceTo(vectors, best, point);
  for (let moved = true; moved;) {
    moved = false;
    for (const nb of graph.cells.neighbors[best]!) {
      const distance = distanceTo(vectors, nb, point);
      if (distance >= least) continue;
      least = distance;
      best = nb;
      moved = true;
    }
  }
  return best;
}

/** The land cell nearest a point among the nearest cell and two rings round it. */
function nearestLandCell(graph: WorldGraph, cell: number, point: readonly number[]): number {
  const { isLand, neighbors } = graph.cells;
  if (isLand[cell]) return cell;
  const vectors = cellVectors(graph);
  let best = -1;
  let least = Infinity;
  for (const near of neighbors[cell]!) {
    for (const candidate of [near, ...neighbors[near]!]) {
      if (!isLand[candidate]) continue;
      const distance = distanceTo(vectors, candidate, point);
      if (distance >= least) continue;
      least = distance;
      best = candidate;
    }
  }
  return best;
}

/**
 * The cell each land pixel reads: its nearest land cell. An island too small to hold any cell's centre, with no land
 * cell beside it either, makes its nearest cell land, so that it has a climate of its own latitude.
 */
function cellsOfPixels(graph: WorldGraph, pixels: readonly Pixel[]): (cell: number) => number {
  const { isLand, neighbors, h } = graph.cells;
  const points = pixels.map(({ lng, lat }) => toXYZ(lng, lat));
  let from = 0;
  const nearest = pixels.map(({ height }, i) => {
    from = nearestCell(graph, from, points[i]!);
    if (!isLand[from] && !neighbors[from]!.some((nb) => isLand[nb])) {
      isLand[from] = 1;
      h[from] = height;
    }
    return from;
  });
  return (i) => nearestLandCell(graph, nearest[i]!, points[i]!);
}

/**
 * The warmth and rainfall that bend the model least on a sample of the drawn land; the stored ones instead when the
 * search tries them and the best beats them by no more than `KEEP_MARGIN` a cell.
 */
function chooseSettings(
  graph: WorldGraph,
  inputs: ClimateInputs,
  zones: DrawnZones,
  stored?: ClimateSettings
): ClimateSettings {
  const { width } = CLIMATE_GRID;
  const sample = Array.from({ length: graph.cells.n }, (_, cell) => cell)
    .filter((cell) => graph.cells.isLand[cell])
    .filter((_, i) => i % SAMPLE_STEP === 0)
    .flatMap((cell) => {
      const lat = cellLat(graph, cell);
      const [x, y] = climatePixelAt(cellLng(graph, cell), lat);
      const rule = zones.rules[zones.grid[y * width + x]! - 1];
      return rule ? [{ cell, rule, southern: lat < 0 }] : [];
    });
  let best: ClimateSettings = { temperatureOffset: 0, precipitationScale: 1 };
  let held: { settings: ClimateSettings; stretch: number } | null = null;
  const temps = new Float64Array(12);
  const rains = new Float64Array(12);
  let least = Infinity;
  for (const temperatureOffset of WARMTH) {
    for (const precipitationScale of RAINFALL) {
      const settings = { temperatureOffset, precipitationScale };
      let stretch = 0;
      for (const { cell, rule, southern } of sample) {
        monthsAt(graph, inputs, settings, cell, temps, rains);
        stretch += stretchOf(fitMonths(rule, temps, rains, southern));
      }
      if (
        temperatureOffset === stored?.temperatureOffset &&
        precipitationScale === stored.precipitationScale
      ) {
        held = { settings, stretch };
      }
      if (stretch >= least) continue;
      least = stretch;
      best = settings;
    }
  }
  return held && held.stretch <= least + KEEP_MARGIN * sample.length ? held.settings : best;
}

/** `heights` null: the land is flat at sea level. `stored`: the realm's warmth and rainfall from its last run. */
export function buildClimateGrid({
  heights,
  land,
  zones,
  stored,
}: {
  heights: HeightGrid | null;
  land: LandAt;
  zones: DrawnZones;
  stored?: ClimateSettings;
}): { grid: ClimateGrid; settings: ClimateSettings } {
  const { width, height, values } = CLIMATE_GRID;
  const grid = new Int16Array(width * height * values);
  for (let at = values - 1; at < grid.length; at += values) grid[at] = CLIMATE_SEA;

  const pixels = landPixels(heights, land);
  const graph = realmMesh(heights, land);
  const cellOf = cellsOfPixels(graph, pixels);
  computeCoastalDistance(graph);
  const inputs = traceClimate(graph);
  const settings = chooseSettings(graph, inputs, zones, stored);

  const temps = new Float64Array(12);
  const rains = new Float64Array(12);
  pixels.forEach((pixel, i) => {
    const cell = cellOf(i);
    monthsAt(graph, inputs, settings, cell, temps, rains);
    // The cell's months, moved to the pixel's own height
    const drop = inputs.heights[cell]! - pixel.height;
    const warmer = (drop / 1000) * CLIMATE_CONSTANTS.lapseRatePerKm;
    const from = pixel.at * values;
    for (let month = 0; month < 12; month++) {
      grid[from + month] = Math.round((temps[month]! + warmer) * 10);
      grid[from + 12 + month] = Math.round(rains[month]!);
    }
    grid[from + 24] = pixel.height;
  });
  return { grid, settings };
}
