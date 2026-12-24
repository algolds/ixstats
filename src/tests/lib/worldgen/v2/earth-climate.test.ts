/**
 * The climate stage scored against the real Earth: Earth's land and heights go in, twelve months come out of every
 * land cell, and the Köppen code they make is compared with the observed map by main group (A tropical, B dry,
 * C temperate, D continental, E polar), by two-letter class, by region and by strip of longitude.
 *
 * Fixture `earth-climate.bin.gz`: two 720×360 byte grids (row 0 at 90°N, column 0 at 180°W). The first is 0 for
 * sea, else 1 + the height in steps of 6890/255 m (NASA Blue Marble topography, as bundled by planet-factory/claude,
 * MIT). The second is 0 where nothing was observed, else 1 + the index of the observed code in `KOTTEK_CODES`
 * (Kottek et al. 2006, doi:10.1127/0941-2948/2006/0130).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { classifyMonths } from "~/lib/worldgen/climate-rules";
import { DEFAULT_PARAMS } from "~/lib/worldgen/v2/config";
import { computeCoastalDistance } from "~/lib/worldgen/v2/helpers/flood-fill";
import {
  computeHydroClimate,
  seasonalAmplitude,
  traceUpwind,
} from "~/lib/worldgen/v2/hydro-climate";
import { cellAreaKm2, cellLat, cellLng, createMesh } from "~/lib/worldgen/v2/mesh";
import type { WorldGraph } from "~/lib/worldgen/v2/types";

const WIDTH = 720;
const HEIGHT = 360;
const METRES_PER_STEP = 6890 / 255;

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

const earth = gunzipSync(readFileSync(join(__dirname, "../../../fixtures/earth-climate.bin.gz")));

function gridIndex(graph: WorldGraph, cell: number): number {
  const x = Math.min(WIDTH - 1, Math.floor((cellLng(graph, cell) + 180) * 2));
  const y = Math.min(HEIGHT - 1, Math.floor((90 - cellLat(graph, cell)) * 2));
  return y * WIDTH + x;
}

/** The mesh with the Earth's land and heights, through the climate stage. */
function earthGraph(): WorldGraph {
  const graph = createMesh(42, DEFAULT_PARAMS.cellCount, DEFAULT_PARAMS.lloydIterations);
  const { cells } = graph;
  for (let i = 0; i < cells.n; i++) {
    const height = earth[gridIndex(graph, i)]!;
    cells.isLand[i] = height > 0 ? 1 : 0;
    cells.h[i] = height > 0 ? (height - 1) * METRES_PER_STEP : -3000;
  }
  computeCoastalDistance(graph);
  computeHydroClimate(graph, { ...DEFAULT_PARAMS, hasRivers: false, hasLakes: false });
  return graph;
}

const graph = earthGraph();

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

const { landKm } = traceUpwind(graph);

/** The yearly mean and seasonal swing as a cosine year peaking in July (January in the south), rain spread evenly. */
const todaysMonths: MonthsOf = (cell, temps, rains) => {
  const lat = cellLat(graph, cell);
  const swing = seasonalAmplitude(Math.abs(lat), landKm[cell]!) * (lat < 0 ? -1 : 1);
  for (let month = 0; month < 12; month++) {
    temps[month] = graph.cells.temp[cell]! + swing * Math.cos((2 * Math.PI * (month - 6)) / 12);
    rains[month] = graph.cells.prec[cell]! / 12;
  }
};

/** Today's model, in percent. */
const TODAY = {
  group: 67.9,
  twoLetter: 40.0,
  strips: [69.3, 66.3],
  regions: {
    Arabia: 24,
    Gobi: 29,
    "Eastern US": 14,
    "East China": 25,
    India: 41,
    "Western US": 30,
    "Central Asia": 35,
    Patagonia: 53,
    "North-west Europe": 47,
    Siberia: 97,
    Sahara: 81,
    Australia: 77,
    Amazon: 100,
  },
};

const figures = (
  score: Omit<EarthScore, "continentalAsPolar" | "strips"> & { strips: number[] }
) => ({
  "main group": score.group,
  "two-letter class": score.twoLetter,
  "first strips": score.strips[0]!,
  "other strips": score.strips[1]!,
  ...score.regions,
});

describe("the climate stage on the real Earth", () => {
  const score = scoreEarth(todaysMonths);
  const measured: Record<string, number> = figures(score);

  it.each(Object.entries(figures(TODAY)))("%s: %d%% right", (name, percent) => {
    expect(measured[name]! * 100).toBeCloseTo(percent, 0);
  });

  it("gives continental land a summer warm enough for trees: under 4% of the land reads polar instead", () => {
    expect(score.continentalAsPolar).toBeLessThan(0.04);
  });
});
