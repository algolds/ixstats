/**
 * What `monthsAt` must do on any world, checked on a small generated one: follow the two settings, treat the
 * hemispheres alike and pass smoothly over the equator. How close it comes to the real Earth is
 * `earth-climate.test.ts`.
 */

import { monthsAt, traceClimate, type ClimateSettings } from "~/lib/worldgen/v2/climate-months";
import { DEFAULT_PARAMS } from "~/lib/worldgen/v2/config";
import { generateWorld } from "~/lib/worldgen/v2/index";
import type { WorldGraph } from "~/lib/worldgen/v2/types";

const NEUTRAL: ClimateSettings = { temperatureOffset: 0, precipitationScale: 1 };
const graph = generateWorld({ ...DEFAULT_PARAMS, cellCount: 8000 }).graph!;
const inputs = traceClimate(graph);
const cells = Array.from({ length: graph.cells.n }, (_, cell) => cell);

interface Year {
  temps: Float64Array;
  rains: Float64Array;
}
function yearOf(
  world: WorldGraph,
  traced: typeof inputs,
  settings: ClimateSettings,
  cell: number
): Year {
  const year = { temps: new Float64Array(12), rains: new Float64Array(12) };
  monthsAt(world, traced, settings, cell, year.temps, year.rains);
  return year;
}
const total = (rains: Float64Array): number => rains.reduce((sum, rain) => sum + rain, 0);
/** The largest gap between two years, month against month. */
const widest = (a: Float64Array, b: Float64Array): number =>
  Math.max(...a.map((value, month) => Math.abs(value - b[month]!)));

/** The same world with every cell's latitude changed. */
function withLatitudes(latitudeOf: (lat: number) => number): WorldGraph {
  const p = graph.cells.p.map((value, i) => (i % 2 === 1 ? latitudeOf(value) : value));
  return {
    ...graph,
    cells: { ...graph.cells, p, oceanCurrentInfluence: new Float32Array(graph.cells.n) },
  };
}

describe("a cell's twelve months", () => {
  it("are warmer by exactly the warmth setting, every month", () => {
    const warmer = { ...NEUTRAL, temperatureOffset: 3 };
    const wrong = cells.filter((cell) => {
      const before = yearOf(graph, inputs, NEUTRAL, cell).temps;
      const after = yearOf(graph, inputs, warmer, cell).temps;
      return after.some((temp, month) => Math.abs(temp - before[month]! - 3) > 1e-9);
    });
    expect(wrong).toEqual([]);
  });

  it("scale with the rainfall setting, every month alike, where the year is not near the ceiling", () => {
    const halved = { ...NEUTRAL, precipitationScale: 0.5 };
    const ordinary = cells.filter(
      (cell) => total(yearOf(graph, inputs, NEUTRAL, cell).rains) < 2500
    );
    expect(ordinary.length).toBeGreaterThan(cells.length / 2);
    const wrong = ordinary.filter((cell) => {
      const before = yearOf(graph, inputs, NEUTRAL, cell).rains;
      const after = yearOf(graph, inputs, halved, cell).rains;
      return after.some((rain, month) => Math.abs(rain - before[month]! / 2) > 1e-9);
    });
    expect(wrong).toEqual([]);
  });

  it("never pass 5,000 mm a year, rise with the rainfall setting all the same, and keep the shape of the seasons", () => {
    const wetter = { ...NEUTRAL, precipitationScale: 3 };
    let limited = 0;
    for (const cell of cells) {
      const before = yearOf(graph, inputs, NEUTRAL, cell).rains;
      const after = yearOf(graph, inputs, wetter, cell).rains;
      if (total(after) < 3 * total(before) - 1) limited++;
      const factor = total(after) / total(before);
      const shaped = after.map((rain, month) => rain - factor * before[month]!);
      if (total(after) > 5000 || factor <= 1 || shaped.some((gap) => Math.abs(gap) > 1e-6))
        throw new Error(`cell ${cell}: ${total(before)} mm became ${total(after)} mm`);
    }
    expect(limited).toBeGreaterThan(100);
  });

  it("are the same year shifted by six months on the north-south mirror of the world", () => {
    const mirror = withLatitudes((lat) => -lat);
    const mirrored = traceClimate(mirror);
    const shift = (year: Float64Array) => year.map((_, month) => year[(month + 6) % 12]!);
    const wrong = cells.filter((cell) => {
      const here = yearOf(graph, inputs, NEUTRAL, cell);
      const there = yearOf(mirror, mirrored, NEUTRAL, cell);
      return (
        widest(here.temps, shift(there.temps)) > 1e-6 ||
        widest(here.rains, shift(there.rains)) > 1e-6
      );
    });
    expect(wrong).toEqual([]);
  });

  // The seasons change sides at the equator, so whatever depends on the hemisphere has to be gone there
  it("do not jump at the equator: a place a hair north of it has the year of the place a hair south", () => {
    const north = withLatitudes(() => 1e-6);
    const south = withLatitudes(() => -1e-6);
    const land = cells.filter((cell) => graph.cells.isLand[cell]);
    const gaps = land.map((cell) => {
      const a = yearOf(north, inputs, NEUTRAL, cell);
      const b = yearOf(south, inputs, NEUTRAL, cell);
      return { temp: widest(a.temps, b.temps), rain: widest(a.rains, b.rains) };
    });
    expect(Math.max(...gaps.map(({ temp }) => temp))).toBeLessThan(0.05);
    expect(Math.max(...gaps.map(({ rain }) => rain))).toBeLessThan(1);
  });
});
