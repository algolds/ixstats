/**
 * UPG v2 — Unified Hydrology & Climate Pass
 *
 * Executes the cross-referencing sub-passes that compute hydrology and climate together:
 * 1. Twelve months of temperature and rain per cell (`climate-months.ts`), kept as their mean and sum; aridity
 * 2. Priority-flood depression filling & downstream flow routing
 * 3. Flux accumulation, river networks with tributaries, watersheds
 * 4. Lakes in the deepest filled depressions, up to `lakeCoverage` of land
 * 5. Trewartha biome classification (12 biomes) of the twelve months
 */

import { classifyMonths } from "../climate-rules";
import { monthsAt, traceClimate, type ClimateInputs } from "./climate-months";
import type { WorldGraph, WorldGenParams, RiverNetwork } from "./types";
import { CLIMATE_CONSTANTS, getElevationZone, ICE_CAP_BIOME, TREWARTHA_BIOMES } from "./config";
import { MinHeap } from "./helpers/heap";
import { cellLat, cellLng, cellAreaKm2, lngDelta } from "./mesh";

/** One cell's year, refilled for every cell. */
const temps = new Float64Array(12);
const rains = new Float64Array(12);

/**
 * Main entry point for the unified hydrology and climate pass.
 * Mutates graph.cells attributes and populates graph.rivers and graph.watersheds in-place.
 */
export function computeHydroClimate(graph: WorldGraph, params: WorldGenParams): void {
  const { cells } = graph;
  const n = cells.n;

  const inputs = traceClimate(graph);
  computeYears(graph, inputs, params);

  const depressionDepths = fillDepressionsAndRouteFlow(graph);

  // Recalibrate elevation zones to match the filled heightmap
  for (let i = 0; i < n; i++) {
    const isLand = cells.h[i]! >= 0;
    cells.isLand[i] = isLand ? 1 : 0;
    cells.elevZone[i] = isLand ? getElevationZone(cells.h[i]!) : 0;
  }

  // The filled heights and the land are final from here on
  const land = landByHeightDesc(graph);
  accumulateFlux(graph, land);
  graph.rivers = [];
  graph.watersheds = [];
  cells.river.fill(0);
  cells.watershed.fill(0);
  if (params.hasRivers) generateRiverNetworks(graph, params, land);
  cells.lake.fill(0);
  if (params.hasLakes) generateLakes(graph, params, depressionDepths);

  classifyBiomes(graph, inputs, params);
}

/** Planar east/north offset in degrees from cell a to cell b, longitude scaled by cos(lat) and seam-wrapped. */
function offset(graph: WorldGraph, a: number, b: number): [number, number] {
  const lat = cellLat(graph, a);
  return [
    lngDelta(cellLng(graph, a), cellLng(graph, b)) * Math.cos((lat * Math.PI) / 180),
    cellLat(graph, b) - lat,
  ];
}

// Pass 1: The year's temperature and rain

/** Köppen dry threshold (mm/yr, evenly spread rain): below it, evaporation outpaces rainfall. */
function dryThreshold(temp: number): number {
  return 20 * Math.max(0, temp) + 140;
}

/** The mean and the sum of every cell's twelve months, at sea too. */
function computeYears(graph: WorldGraph, inputs: ClimateInputs, params: WorldGenParams): void {
  const { cells } = graph;
  for (let i = 0; i < cells.n; i++) {
    monthsAt(graph, inputs, params, i, temps, rains);
    let heat = 0;
    let rain = 0;
    for (let month = 0; month < 12; month++) {
      heat += temps[month]!;
      rain += rains[month]!;
    }
    cells.temp[i] = heat / 12;
    cells.prec[i] = rain;
    // Aridity 0..1: 0.5 sits on the dry threshold
    cells.aridity[i] = Math.max(0, Math.min(1, 1 - rain / (2 * dryThreshold(heat / 12))));
  }
}

// Pass 2: Depression Filling & Flow Routing

/**
 * Priority-flood from the ocean: every land cell gets a monotone path to the sea.
 * Returns how far each land cell was raised (the depth of the depression it sits in).
 */
function fillDepressionsAndRouteFlow(graph: WorldGraph): Float32Array {
  const { cells } = graph;
  const n = cells.n;

  cells.downstream.fill(-1);
  const filledH = new Float64Array(cells.h);
  const depressionDepths = new Float32Array(n);
  const visited = new Uint8Array(n);
  const heap = new MinHeap();

  for (let i = 0; i < n; i++) {
    if (!cells.isLand[i]) {
      visited[i] = 1;
      heap.push(filledH[i]!, i);
    }
  }

  while (heap.size > 0) {
    const elev = heap.peekKey()!;
    const cell = heap.pop();
    for (const nb of cells.neighbors[cell]!) {
      if (visited[nb]) continue;
      visited[nb] = 1;
      // Raise a cell sitting below its spill point, with a tiny gradient so water keeps moving
      if (filledH[nb]! <= elev) filledH[nb] = elev + 0.01;
      heap.push(filledH[nb]!, nb);
    }
  }

  for (let i = 0; i < n; i++) {
    if (!cells.isLand[i]) continue;
    depressionDepths[i] = Math.max(0, filledH[i]! - cells.h[i]!);
    cells.h[i] = filledH[i]!;
  }

  // Steepest descent on the filled surface
  for (let i = 0; i < n; i++) {
    if (!cells.isLand[i]) continue;
    let lowestNb = -1;
    let lowestElev = cells.h[i]!;
    for (const nb of cells.neighbors[i]!) {
      if (cells.h[nb]! < lowestElev) {
        lowestElev = cells.h[nb]!;
        lowestNb = nb;
      }
    }
    cells.downstream[i] = lowestNb;
  }

  return depressionDepths;
}

// Pass 3: Rivers, Tributaries & Watersheds

/** Land cells ordered from highest to lowest (sources before mouths). */
function landByHeightDesc(graph: WorldGraph): number[] {
  const land: number[] = [];
  for (let i = 0; i < graph.cells.n; i++) if (graph.cells.isLand[i]) land.push(i);
  return land.sort((a, b) => graph.cells.h[b]! - graph.cells.h[a]!);
}

/** `land` is landByHeightDesc(graph). */
function accumulateFlux(graph: WorldGraph, land: number[]): void {
  const { cells } = graph;
  cells.flux.fill(0);
  for (const c of land) cells.flux[c] = Math.max(1, cells.prec[c]! * 0.05);
  for (const c of land) {
    const ds = cells.downstream[c]!;
    if (ds >= 0 && cells.isLand[ds]) cells.flux[ds] += cells.flux[c]!;
  }
}

function riverLengthKm(graph: WorldGraph, path: number[]): number {
  let km = 0;
  for (let j = 0; j < path.length - 1; j++) {
    const [dx, dy] = offset(graph, path[j]!, path[j + 1]!);
    km += Math.hypot(dx, dy) * 111;
  }
  return Math.round(km);
}

/** `land` is landByHeightDesc(graph). */
function generateRiverNetworks(graph: WorldGraph, params: WorldGenParams, land: number[]): void {
  const { cells } = graph;
  if (land.length === 0) return;

  // Rivers occupy roughly the top `share` of land cells by accumulated flux
  const share = Math.min(0.3, CLIMATE_CONSTANTS.riverCellShare * params.riverDensity);
  const fluxAscending = Float64Array.from(land, (c) => cells.flux[c]!).sort();
  const rank = Math.min(land.length - 1, Math.floor(land.length * share));
  const fluxCutoff = fluxAscending[land.length - 1 - rank]!;

  const byId = new Map<number, RiverNetwork>();
  let riverId = 1;
  for (const c of land) {
    if (cells.flux[c]! < fluxCutoff || cells.river[c] !== 0) continue;

    // Trace downstream to the sea, or to the river this one joins as a tributary
    const path: number[] = [];
    let joins = 0;
    let curr = c;
    while (curr >= 0 && cells.isLand[curr]) {
      if (cells.river[curr] !== 0) {
        joins = cells.river[curr]!;
        path.push(curr); // the confluence cell, so the lines meet
        break;
      }
      path.push(curr);
      curr = cells.downstream[curr]!;
    }

    const ownCells = joins ? path.slice(0, -1) : path;
    if (path.length < 3 || ownCells.length === 0) continue;
    for (const pc of ownCells) cells.river[pc] = riverId;

    const mouth = path[path.length - 1]!;
    const river: RiverNetwork = {
      id: riverId,
      name: `River ${riverId}`,
      cells: path,
      source: path[0]!,
      mouth,
      flux: cells.flux[mouth]!,
      lengthKm: Math.max(1, riverLengthKm(graph, path)),
      tributaries: [],
    };
    graph.rivers.push(river);
    byId.set(riverId, river);
    byId.get(joins)?.tributaries.push(riverId);
    riverId++;
  }

  // Watersheds: each land cell belongs to the first river its flow path reaches
  for (let k = land.length - 1; k >= 0; k--) {
    const c = land[k]!;
    const ds = cells.downstream[c]!;
    cells.watershed[c] =
      cells.river[c]! > 0
        ? cells.river[c]!
        : ds >= 0 && cells.isLand[ds]
          ? cells.watershed[ds]!
          : 0;
  }
  const area = new Map<number, number>();
  const members = new Map<number, number[]>();
  for (const c of land) {
    const ws = cells.watershed[c]!;
    if (!ws) continue;
    area.set(ws, (area.get(ws) ?? 0) + cellAreaKm2(graph, c));
    if (!members.has(ws)) members.set(ws, []);
    members.get(ws)!.push(c);
  }
  for (const river of graph.rivers) {
    graph.watersheds.push({
      id: river.id,
      cells: members.get(river.id) ?? [],
      river: river.id,
      areaKm2: Math.round(area.get(river.id) ?? 0),
      isEndorheic: false,
    });
  }
}

// Pass 4: Lakes (filled depressions)

/**
 * Lakes are the deepest filled depressions (by water volume), added until their surface reaches
 * `lakeCoverage` of land. Basins over a sixth of that surface are skipped (salt flats, marsh).
 */
function generateLakes(graph: WorldGraph, params: WorldGenParams, depths: Float32Array): void {
  const { cells, features } = graph;
  const n = cells.n;
  let landCount = 0;
  for (let i = 0; i < n; i++) landCount += cells.isLand[i]!;
  let budget = Math.round(landCount * params.lakeCoverage);
  if (budget <= 0) return;
  // Spread the surface over many lakes: no single lake takes more than a sixth of it
  const maxLake = Math.max(1, Math.round(budget / 6));

  const seen = new Uint8Array(n);
  const basins: { cells: number[]; volume: number }[] = [];
  for (let i = 0; i < n; i++) {
    if (seen[i] || !cells.isLand[i] || depths[i]! <= 1) continue;
    const basin: number[] = [];
    let volume = 0;
    const stack = [i];
    seen[i] = 1;
    while (stack.length > 0) {
      const c = stack.pop()!;
      basin.push(c);
      volume += depths[c]!;
      for (const nb of cells.neighbors[c]!) {
        if (!seen[nb] && cells.isLand[nb] && depths[nb]! > 1) {
          seen[nb] = 1;
          stack.push(nb);
        }
      }
    }
    basins.push({ cells: basin, volume });
  }
  basins.sort((a, b) => b.volume - a.volume);

  let nextLakeId = features.reduce((m, f) => Math.max(m, f.id), 0) + 1;
  for (const basin of basins) {
    if (budget <= 0) break;
    if (basin.cells.length > maxLake) continue;
    const lakeId = nextLakeId++;
    let areaKm2 = 0;
    for (const c of basin.cells) {
      cells.lake[c] = lakeId;
      areaKm2 += cellAreaKm2(graph, c);
    }
    budget -= basin.cells.length;
    features.push({
      id: lakeId,
      type: "lake",
      cellCount: basin.cells.length,
      areaKm2: Math.round(areaKm2),
      name: `Lake ${lakeId}`,
      border: false,
    });
  }
}

// Pass 5: Biomes (Trewartha)

/** Land from this height (m) up is highland, unless it is under ice. */
const HIGHLAND_HEIGHT = 2300;
const HIGHLAND_BIOME = 11;
/** The sea's biome is only told apart as ice or open water; open water takes the oceanic type's id. */
const OPEN_SEA_BIOME = 6;
const BIOME_OF_CODE = new Map(TREWARTHA_BIOMES.map(({ code, id }) => [code, id]));

/** The Trewartha type of the months in `temps` and `rains`; ids index TREWARTHA_BIOMES. */
function classifyLandBiome(mean: number, height: number, southern: boolean): number {
  // Cold enough for an ice sheet that keeps itself, whatever its summer
  if (mean < CLIMATE_CONSTANTS.iceSheetTemp) return ICE_CAP_BIOME;
  if (height >= HIGHLAND_HEIGHT && Math.max(...temps) > 0) return HIGHLAND_BIOME;
  return BIOME_OF_CODE.get(classifyMonths("trewartha", temps, rains, southern))!;
}

function classifyBiomes(graph: WorldGraph, inputs: ClimateInputs, params: WorldGenParams): void {
  const { cells } = graph;
  for (let i = 0; i < cells.n; i++) {
    const mean = cells.temp[i]!;
    if (!cells.isLand[i]) {
      // Sea ice where the water stays frozen most of the year
      cells.biome[i] = mean < CLIMATE_CONSTANTS.seaIceTemp ? ICE_CAP_BIOME : OPEN_SEA_BIOME;
      continue;
    }
    monthsAt(graph, inputs, params, i, temps, rains);
    cells.biome[i] = classifyLandBiome(mean, cells.h[i]!, cellLat(graph, i) < 0);
  }
}
