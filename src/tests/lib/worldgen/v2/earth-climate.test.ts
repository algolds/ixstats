/**
 * The climate stage scored against the real Earth: Earth's land and heights go in, and the main Köppen group
 * (A tropical, B dry, C temperate, D continental, E polar) of every land cell is compared with the observed map.
 *
 * Fixture `earth-climate.bin.gz`: two 720×360 byte grids (row 0 at 90°N, column 0 at 180°W). The first is 0 for
 * sea, else 1 + the height in steps of 6890/255 m (NASA Blue Marble topography, as bundled by planet-factory/claude,
 * MIT). The second is the letter of the observed group (Kottek et al. 2006, doi:10.1127/0941-2948/2006/0130).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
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
const GROUPS = ["A", "B", "C", "D", "E"] as const;
type Group = (typeof GROUPS)[number];

const earth = gunzipSync(readFileSync(join(__dirname, "../../../fixtures/earth-climate.bin.gz")));

function gridIndex(graph: WorldGraph, cell: number): number {
  const x = Math.min(WIDTH - 1, Math.floor((cellLng(graph, cell) + 180) * 2));
  const y = Math.min(HEIGHT - 1, Math.floor((90 - cellLat(graph, cell)) * 2));
  return y * WIDTH + x;
}

/** Kottek's rules on an annual mean, half the annual range (both °C) and evenly spread rain (mm/yr). */
function koppenGroup(mean: number, amplitude: number, rain: number): Group {
  if (mean + amplitude < 10) return "E";
  if (rain < 20 * Math.max(0, mean) + 140) return "B";
  if (mean - amplitude >= 18) return "A";
  return mean - amplitude > -3 ? "C" : "D";
}

/** Share of the scored land (0-1) by observed group, then by modelled group. */
function scoreEarth(): Record<Group, Record<Group, number>> {
  const graph = createMesh(42, DEFAULT_PARAMS.cellCount, DEFAULT_PARAMS.lloydIterations);
  const { cells } = graph;
  for (let i = 0; i < cells.n; i++) {
    const height = earth[gridIndex(graph, i)]!;
    cells.isLand[i] = height > 0 ? 1 : 0;
    cells.h[i] = height > 0 ? (height - 1) * METRES_PER_STEP : -3000;
  }
  computeCoastalDistance(graph);
  computeHydroClimate(graph, { ...DEFAULT_PARAMS, hasRivers: false, hasLakes: false });
  const { landKm } = traceUpwind(graph);

  const row = () => ({ A: 0, B: 0, C: 0, D: 0, E: 0 });
  const share = { A: row(), B: row(), C: row(), D: row(), E: row() };
  let total = 0;
  for (let i = 0; i < cells.n; i++) {
    const observed = GROUPS.find(
      (g) => g.charCodeAt(0) === earth[WIDTH * HEIGHT + gridIndex(graph, i)]
    );
    if (!cells.isLand[i] || !observed) continue;
    const amplitude = seasonalAmplitude(Math.abs(cellLat(graph, i)), landKm[i]!);
    const area = cellAreaKm2(graph, i);
    share[observed][koppenGroup(cells.temp[i]!, amplitude, cells.prec[i]!)] += area;
    total += area;
  }
  for (const observed of GROUPS) for (const g of GROUPS) share[observed][g] /= total;
  return share;
}

describe("the climate stage on the real Earth", () => {
  const share = scoreEarth();

  // A ratchet: raise the floor when the climate model gets better, never lower it
  it("puts at least 67.5% of the land in its observed main climate group", () => {
    const right = GROUPS.reduce((sum, g) => sum + share[g][g], 0);
    expect(right).toBeGreaterThanOrEqual(0.675);
  });

  it("gives continental land a summer warm enough for trees: under 4% of the land reads polar instead", () => {
    expect(share.D.E).toBeLessThan(0.04);
  });
});
