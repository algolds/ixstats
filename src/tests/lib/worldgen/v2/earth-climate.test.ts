/**
 * The monthly climate scored against the real Earth: Earth's land and heights go in, twelve months come out of every
 * land cell, and the Köppen code they make is compared with the observed map by main group (A tropical, B dry,
 * C temperate, D continental, E polar), by two-letter class, by region and by strip of longitude.
 *
 * Fixture `earth-climate.bin.gz`: two 720×360 byte grids (row 0 at 90°N, column 0 at 180°W). The first is 0 for
 * sea, else 1 + the height in steps of 6890/255 m (NASA Blue Marble topography, as bundled by planet-factory/claude,
 * MIT). The second is 0 where nothing was observed, else 1 + the index of the observed code in `KOTTEK_CODES`
 * (Kottek et al. 2006, doi:10.1127/0941-2948/2006/0130).
 *
 * Fixture `earth-normals.bin.gz`: observed months, the means of 1991 to 2000 from CRU TS v4.10 (Climatic Research Unit,
 * University of East Anglia; Harris et al. 2020, doi:10.1038/s41597-020-0453-3). The data and the fixture are under the
 * Open Database License 1.0, contents under the Database Contents License 1.0: see `earth-normals.LICENSE.md`. Two
 * blocks of twelve 180×90 grids, January first (row 0 at 90°N, column 0 at 180°W): int16 tenths of a degree, then uint16
 * mm of rain. A 2° cell is the mean of its 0.5° cells with data, and counts when at least 4 of the 16 (a quarter) have
 * some; the others hold -32768 as temperature. CRU covers no sea and no Antarctica.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { classifyMonths } from "~/lib/worldgen/climate-rules";
import { monthsAt, traceClimate } from "~/lib/worldgen/v2/climate-months";
import { CLIMATE_CONSTANTS, DEFAULT_PARAMS, TREWARTHA_BIOMES } from "~/lib/worldgen/v2/config";
import { computeCoastalDistance } from "~/lib/worldgen/v2/helpers/flood-fill";
import { computeHydroClimate } from "~/lib/worldgen/v2/hydro-climate";
import { cellAreaKm2, cellLat, cellLng, createMesh } from "~/lib/worldgen/v2/mesh";
import type { WorldGraph } from "~/lib/worldgen/v2/types";

const WIDTH = 720;
const HEIGHT = 360;
const METRES_PER_STEP = 6890 / 255;
const MONTHS = Array.from({ length: 12 }, (_, month) => month);

// The order is the fixture's encoding
const KOTTEK_CODES = [
  ...["Af", "Am", "As", "Aw", "BWk", "BWh", "BSk", "BSh"],
  ...["Cfa", "Cfb", "Cfc", "Csa", "Csb", "Csc", "Cwa", "Cwb", "Cwc"],
  ...["Dfa", "Dfb", "Dfc", "Dfd", "Dsa", "Dsb", "Dsc", "Dsd", "Dwa", "Dwb", "Dwc", "Dwd"],
  ...["EF", "ET"],
];

/** West, east, south, north. */
const REGIONS: Record<string, readonly [number, number, number, number]> = {
  Arabia: [36, 56, 14, 30],
  Gobi: [90, 115, 38, 46],
  "Eastern US": [-95, -72, 28, 44],
  "East China": [108, 122, 22, 38],
  India: [70, 88, 8, 28],
  "Western US": [-122, -104, 32, 48],
  "Central Asia": [50, 80, 36, 48],
  Patagonia: [-73, -63, -52, -36],
  "North-west Europe": [-8, 20, 44, 58],
  Siberia: [70, 130, 52, 68],
  Sahara: [-10, 32, 17, 29],
  Australia: [114, 152, -37, -14],
  Amazon: [-70, -50, -10, 2],
};

/** Writes a cell's January to December into `temps` (°C) and `rains` (mm). */
type MonthsOf = (cell: number, temps: Float64Array, rains: Float64Array) => void;

/** Shares of the scored land, 0 to 1. Regions and strips are by main group. */
interface EarthScore {
  group: number;
  twoLetter: number;
  regions: Record<string, number>;
  /** Longitude strips 30° wide: every other one from 180°W, then the ones between. */
  strips: [number, number];
  /** Observed continental, modelled polar. */
  continentalAsPolar: number;
}

const fixture = (name: string) =>
  gunzipSync(readFileSync(join(__dirname, "../../../fixtures", `${name}.bin.gz`)));
const earth = fixture("earth-climate");
const normals = fixture("earth-normals");

const NORMALS_WIDTH = 180;
const NORMALS_HEIGHT = 90;
const NORMALS_MONTH = NORMALS_WIDTH * NORMALS_HEIGHT;
const NO_DATA = -32768;

/** The observed year at a place: °C and mm, January first; null where CRU has no data. */
function observedYear(lat: number, lng: number): { temps: number[]; rains: number[] } | null {
  const x = Math.min(NORMALS_WIDTH - 1, Math.floor((lng + 180) / 2));
  const y = Math.min(NORMALS_HEIGHT - 1, Math.floor((90 - lat) / 2));
  const at = MONTHS.map((month) => 2 * (month * NORMALS_MONTH + y * NORMALS_WIDTH + x));
  if (normals.readInt16LE(at[0]) === NO_DATA) return null;
  return {
    temps: at.map((offset) => normals.readInt16LE(offset) / 10),
    rains: at.map((offset) => normals.readUInt16LE(2 * 12 * NORMALS_MONTH + offset)),
  };
}

function gridIndex(graph: WorldGraph, cell: number): number {
  const x = Math.min(WIDTH - 1, Math.floor((cellLng(graph, cell) + 180) * 2));
  const y = Math.min(HEIGHT - 1, Math.floor((90 - cellLat(graph, cell)) * 2));
  return y * WIDTH + x;
}

const sum = (values: Iterable<number>): number => {
  let total = 0;
  for (const value of values) total += value;
  return total;
};

/** The mesh with the Earth's land and heights, as the climate stage gets them. */
function earthGraph(): WorldGraph {
  const graph = createMesh(42, DEFAULT_PARAMS.cellCount, DEFAULT_PARAMS.lloydIterations);
  const { cells } = graph;
  for (let i = 0; i < cells.n; i++) {
    const height = earth[gridIndex(graph, i)]!;
    cells.isLand[i] = height > 0 ? 1 : 0;
    cells.h[i] = height > 0 ? (height - 1) * METRES_PER_STEP : -3000;
  }
  computeCoastalDistance(graph);
  return graph;
}

const graph = earthGraph();
const inputs = traceClimate(graph);
const modelMonths: MonthsOf = (cell, temps, rains) =>
  monthsAt(graph, inputs, DEFAULT_PARAMS, cell, temps, rains);

/** The land cells that have an observed code. */
const scored = Array.from({ length: graph.cells.n }, (_, cell) => ({
  cell,
  lat: cellLat(graph, cell),
  lng: cellLng(graph, cell),
  area: cellAreaKm2(graph, cell),
  observed: KOTTEK_CODES[earth[WIDTH * HEIGHT + gridIndex(graph, cell)]! - 1] ?? "",
})).filter(({ cell, observed }) => graph.cells.isLand[cell] && observed);

/** As and Aw are one class. */
const twoLetters = (code: string): string => (code === "As" ? "Aw" : code.slice(0, 2));

interface Tally {
  right: number;
  total: number;
}
const tally = (): Tally => ({ right: 0, total: 0 });
const shareOf = ({ right, total }: Tally): number => right / total;
function add(to: Tally, area: number, right: boolean): void {
  to.total += area;
  if (right) to.right += area;
}

function scoreEarth(monthsOf: MonthsOf): EarthScore {
  const temps = new Float64Array(12);
  const rains = new Float64Array(12);
  const group = tally();
  const twoLetter = tally();
  const polar = tally();
  const strips = [tally(), tally()] as const;
  const regions = Object.entries(REGIONS).map(([name, box]) => ({ name, box, score: tally() }));
  for (const { cell, lat, lng, area, observed } of scored) {
    monthsOf(cell, temps, rains);
    const modelled = classifyMonths("koppen", temps, rains, lat < 0);
    const right = modelled[0] === observed[0];
    add(group, area, right);
    add(twoLetter, area, twoLetters(modelled) === twoLetters(observed));
    add(strips[(lng + 180) % 60 < 30 ? 0 : 1], area, right);
    add(polar, area, observed[0] === "D" && modelled[0] === "E");
    for (const { box, score } of regions) {
      const [west, east, south, north] = box;
      if (lng >= west && lng <= east && lat >= south && lat <= north) add(score, area, right);
    }
  }
  return {
    group: shareOf(group),
    twoLetter: shareOf(twoLetter),
    regions: Object.fromEntries(regions.map(({ name, score }) => [name, shareOf(score)])),
    strips: [shareOf(strips[0]), shareOf(strips[1])],
    continentalAsPolar: shareOf(polar),
  };
}

/** Area-weighted mean absolute errors over the land with observed months. */
function errorsOnEarth(monthsOf: MonthsOf): { monthlyTemp: number; yearlyRain: number } {
  const temps = new Float64Array(12);
  const rains = new Float64Array(12);
  let land = 0;
  let monthlyTemp = 0;
  let yearlyRain = 0;
  for (const { cell, lat, lng, area } of scored) {
    const observed = observedYear(lat, lng);
    if (!observed) continue;
    monthsOf(cell, temps, rains);
    land += area;
    for (const month of MONTHS) {
      monthlyTemp += (area * Math.abs(temps[month]! - observed.temps[month]!)) / 12;
    }
    yearlyRain += area * Math.abs(sum(rains) - sum(observed.rains));
  }
  return { monthlyTemp: monthlyTemp / land, yearlyRain: yearlyRain / land };
}

/** The least each region may score, in percent. A mark is never lowered. */
const MARKS: Record<string, number> = {
  Arabia: 60,
  Gobi: 45,
  "Eastern US": 40,
  "East China": 40,
  India: 41,
  "Western US": 27,
  "Central Asia": 32,
  Patagonia: 50,
  "North-west Europe": 44,
  Siberia: 94,
  Sahara: 78,
  Australia: 74,
  Amazon: 97,
};

/**
 * Places a grid turned upside down, mirrored, shifted or cut at the wrong month would not match: latitude, longitude,
 * then the least and most January °C, July °C and mm a year. The last three lie on both sides of 180° and far south.
 */
const PLACES: Array<
  [string, number, number, [number, number], [number, number], [number, number]]
> = [
  ["Oymyakon", 63.5, 142.8, [-50, -38], [10, 18], [150, 450]],
  ["Manaus", -3.1, -60, [25, 29], [25, 29], [2000, 2800]],
  ["Riyadh", 24.7, 46.7, [10, 18], [32, 39], [50, 250]],
  ["Alice Springs", -23.7, 133.9, [26, 32], [9, 15], [150, 450]],
  ["London", 51.5, -0.5, [2, 7], [15, 20], [500, 900]],
  ["Viti Levu, Fiji (178°E)", -17.8, 178, [24, 28], [20, 24], [2000, 3500]],
  ["Chukotka (173°W)", 66.2, -173, [-26, -12], [3, 10], [150, 600]],
  ["Tierra del Fuego", -54, -68.5, [7, 13], [-3, 3], [250, 800]],
];

describe("the observed months", () => {
  it.each(PLACES)("are where they belong: %s", (_, lat, lng, january, july, year) => {
    const { temps, rains } = observedYear(lat, lng)!;
    const outside = (
      [
        [temps[0]!, january],
        [temps[6]!, july],
        [sum(rains), year],
      ] as const
    ).filter(([value, [least, most]]) => value < least || value > most);
    expect(outside).toEqual([]);
  });

  it("cover the land but Antarctica, and no open sea", () => {
    const covered = scored.filter(({ lat }) => lat > -60);
    const seen = covered.filter(({ lat, lng }) => observedYear(lat, lng));
    expect(seen.length / covered.length).toBeGreaterThan(0.97);
    expect([observedYear(0, -140), observedYear(-85, 0)]).toEqual([null, null]);
  });
});

describe("the monthly climate on the real Earth", () => {
  const score = scoreEarth(modelMonths);

  it("puts 70% of the land in the observed main group and 50% in the two-letter class", () => {
    expect(score.group).toBeGreaterThanOrEqual(0.7);
    expect(score.twoLetter).toBeGreaterThanOrEqual(0.5);
  });

  // What the yearly model before this one scored on each set
  it("does no worse on either set of strips than the model it replaced", () => {
    const [first, others] = score.strips;
    expect(first).toBeGreaterThanOrEqual(0.693);
    expect(others).toBeGreaterThanOrEqual(0.663);
  });

  it.each(Object.entries(MARKS))("%s: at least %d%% in the observed main group", (name, mark) => {
    expect(score.regions[name]).toBeGreaterThanOrEqual(mark / 100);
  });

  it("gives continental land a summer warm enough for trees: under 4% of the land reads polar instead", () => {
    expect(score.continentalAsPolar).toBeLessThan(0.04);
  });

  // Measured at 3.29 °C and 397 mm (the yearly model before: 3.87 and 532). The limits may only fall
  it("stays within 3.3 °C of the observed months and 400 mm of the observed yearly rain", () => {
    const { monthlyTemp, yearlyRain } = errorsOnEarth(modelMonths);
    expect(monthlyTemp).toBeLessThanOrEqual(3.3);
    expect(yearlyRain).toBeLessThanOrEqual(400);
  });

  /** The type a cell should be stored with, when its months read as `code`. */
  function storedCode(cell: number, code: string): string {
    const { isLand, temp, h } = graph.cells;
    if (!isLand[cell]) return temp[cell]! < CLIMATE_CONSTANTS.seaIceTemp ? "Fi" : "Do";
    if (temp[cell]! < CLIMATE_CONSTANTS.iceSheetTemp) return "Fi";
    return h[cell]! >= CLIMATE_CONSTANTS.highlandHeight && code !== "Fi" ? "H" : code;
  }

  it("is what the climate stage stores: the months' mean, their sum and their type, though filling raises the land", () => {
    const { cells } = graph;
    computeHydroClimate(graph, { ...DEFAULT_PARAMS, hasRivers: false, hasLakes: false });
    expect(
      inputs.heights.some((height, cell) => cells.isLand[cell] && cells.h[cell]! > height)
    ).toBe(true);
    const temps = new Float64Array(12);
    const rains = new Float64Array(12);
    const wrong: number[] = [];
    for (let cell = 0; cell < cells.n; cell++) {
      modelMonths(cell, temps, rains);
      const mean = sum(temps) / 12;
      const rain = sum(rains);
      const stored =
        Math.abs(cells.temp[cell]! - mean) < 1e-3 && Math.abs(cells.prec[cell]! - rain) < 1e-2;
      const code = classifyMonths("trewartha", temps, rains, cellLat(graph, cell) < 0);
      const typed = TREWARTHA_BIOMES[cells.biome[cell]!]!.code === storedCode(cell, code);
      if (!stored || !typed) wrong.push(cell);
    }
    expect(wrong).toEqual([]);
  });
});
