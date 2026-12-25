/**
 * @jest-environment node
 *
 * A realm's climate grid from a small synthetic map: a continent across the middle latitudes, a one-pixel island, land
 * on both sides of 180° and land at both poles.
 */
import { buildClimateGrid, CLIMATE_GRID, type DrawnZones } from "~/lib/worldgen/climate-grid";
import { classifyMonths, TREWARTHA_CODES, type ZoneRule } from "~/lib/worldgen/climate-rules";
import type { HeightGrid } from "~/lib/worldgen/relief";
import type { ClimateSettings } from "~/lib/worldgen/v2/climate-months";

// A build takes some seconds under Jest and several times that on CI
jest.setTimeout(240_000);

const { width, height, values } = CLIMATE_GRID;
const SEA = -32768;

const inBox = (lng: number, lat: number, w: number, e: number, s: number, n: number) =>
  lng > w && lng < e && lat > s && lat < n;

/** The island is one 0.5° pixel, far from every other land. */
const ISLAND = { lng: -130.25, lat: -20.25 };
const land = (lng: number, lat: number): boolean =>
  inBox(lng, lat, -50, 50, -45, 60) ||
  inBox(lng, lat, ISLAND.lng - 0.25, ISLAND.lng + 0.25, ISLAND.lat - 0.25, ISLAND.lat + 0.25) ||
  ((lng > 170 || lng < -170) && lat > -10 && lat < 10) ||
  lat > 85 ||
  lat < -75;

/** A range down the continent, and sea floor everywhere else. */
const heights: HeightGrid = (() => {
  const metres = new Float32Array(360 * 180).fill(-3000);
  for (let y = 0; y < 180; y++) {
    for (let x = 0; x < 360; x++) {
      const lng = x + 0.5 - 180;
      const lat = 90 - y - 0.5;
      if (land(lng, lat)) metres[y * 360 + x] = Math.abs(lng) < 10 ? 2500 : 200;
    }
  }
  return { width: 360, height: 180, metres };
})();

const NO_ZONES: DrawnZones = { grid: new Uint8Array(width * height), rules: [] };
const build = (zones = NO_ZONES, from: HeightGrid | null = heights, stored?: ClimateSettings) =>
  buildClimateGrid({ heights: from, land, zones, stored });

const lngOf = (x: number) => -180 + (x + 0.5) * 0.5;
const latOf = (y: number) => 90 - (y + 0.5) * 0.5;
const at = (lng: number, lat: number) =>
  Math.floor((90 - lat) * 2) * width + Math.floor((lng + 180) * 2);

function readPixel(grid: Int16Array, pixel: number) {
  const from = pixel * values;
  return {
    temps: Array.from(grid.subarray(from, from + 12), (tenths) => tenths / 10),
    rains: Array.from(grid.subarray(from + 12, from + 24)),
    height: grid[from + 24]!,
  };
}
const meanTemp = (grid: Int16Array, lng: number, lat: number) =>
  readPixel(grid, at(lng, lat)).temps.reduce((sum, t) => sum + t, 0) / 12;

function eachPixel(visit: (pixel: number, lng: number, lat: number) => void): void {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) visit(y * width + x, lngOf(x), latOf(y));
  }
}

describe("a realm's climate grid", () => {
  let plain: ReturnType<typeof build>;
  beforeAll(() => {
    plain = build();
  });

  it("gives every land pixel a year and its height, and marks the sea", () => {
    const wrong: number[] = [];
    eachPixel((pixel, lng, lat) => {
      const { temps, rains, height: metres } = readPixel(plain.grid, pixel);
      if (!land(lng, lat)) {
        if (metres !== SEA) wrong.push(pixel);
        return;
      }
      // An int16 array stores NaN as 0, so a broken year is a year of nothing
      const real = temps.every((t) => t > -90 && t < 60) && temps.some((t) => t !== 0);
      const wet = rains.every((r) => r >= 0) && rains.some((r) => r > 0);
      if (!real || !wet || metres < 0) wrong.push(pixel);
    });
    expect(plain.grid).toHaveLength(width * height * values);
    expect(wrong).toEqual([]);
    expect(plain.settings).toEqual({ temperatureOffset: 0, precipitationScale: 1 });
  });

  it("gives a year to an island that misses every pixel centre", () => {
    // Inside the pixel from 100°W to 99.5°W and 10°S to 10.5°S, clear of its centre
    const islet = (lng: number, lat: number) => inBox(lng, lat, -99.98, -99.85, -10.15, -10.02);
    const { grid } = buildClimateGrid({
      heights,
      land: (lng, lat) => land(lng, lat) || islet(lng, lat),
      zones: NO_ZONES,
    });
    const pixel = readPixel(grid, at(-99.75, -10.25));
    expect(pixel.height).toBe(0);
    expect(pixel.temps.some((t) => t !== 0)).toBe(true);
  });

  it("is the same twice", () => {
    expect(Buffer.from(build().grid.buffer).equals(Buffer.from(plain.grid.buffer))).toBe(true);
  });

  it("gives a tiny island, both sides of 180° and the poles the climate of their own latitude", () => {
    expect(meanTemp(plain.grid, ISLAND.lng, ISLAND.lat)).toBeGreaterThan(18);
    expect(meanTemp(plain.grid, 179.75, 0.25)).toBeGreaterThan(22);
    expect(meanTemp(plain.grid, -179.75, 0.25)).toBeGreaterThan(22);
    expect(meanTemp(plain.grid, 0.25, 89.75)).toBeLessThan(-10);
    expect(meanTemp(plain.grid, 0.25, -89.75)).toBeLessThan(-10);
  });

  it("keeps each pixel's temperatures at that pixel's own height", () => {
    const high = readPixel(plain.grid, at(9.75, 20.25));
    const low = readPixel(plain.grid, at(10.25, 20.25));
    expect([high.height, low.height]).toEqual([2500, 200]);
    // 2,300 m at 6.5 °C a km is about 15 °C, give or take the two places' own difference
    expect(meanTemp(plain.grid, 10.25, 20.25) - meanTemp(plain.grid, 9.75, 20.25)).toBeGreaterThan(
      10
    );
  });

  /** Zones as they would be drawn from a world 3 °C warmer, with the rain warmer air holds. */
  function warmerZones(codes: readonly string[] = TREWARTHA_CODES): DrawnZones {
    const rules: ZoneRule[] = TREWARTHA_CODES.map((code) => ({ system: "trewartha", code }));
    const zones = new Uint8Array(width * height);
    eachPixel((pixel, lng, lat) => {
      if (!land(lng, lat)) return;
      const { temps, rains } = readPixel(plain.grid, pixel);
      const code = classifyMonths(
        "trewartha",
        temps.map((t) => t + 3),
        rains.map((r) => r * Math.exp(0.017 * 3)),
        lat < 0
      );
      if (codes.includes(code)) zones[pixel] = 1 + rules.findIndex((rule) => rule.code === code);
    });
    return { grid: zones, rules };
  }

  it("picks the warmth the drawn zones were drawn with, also over a stored one that fits clearly worse", () => {
    const zones = warmerZones();
    expect(build(zones).settings.temperatureOffset).toBe(3);
    const stored = { temperatureOffset: 0, precipitationScale: 1 };
    expect(build(zones, heights, stored).settings.temperatureOffset).toBe(3);
  });

  it("keeps stored settings that fit about as well as the best, and searches as before without them", () => {
    // Zones that temperature decides: the rainfall hardly moves the score
    const zones = warmerZones(["Dc", "E"]);
    const stored = { temperatureOffset: 3, precipitationScale: 1.25 };
    expect(build(zones).settings).toEqual({ temperatureOffset: 3, precipitationScale: 1 });
    expect(build(zones, heights, stored).settings).toEqual(stored);
  });

  it("keeps stored settings where nothing is drawn, but none the search does not try", () => {
    const stored = { temperatureOffset: -3, precipitationScale: 1.25 };
    expect(build(NO_ZONES, heights, stored).settings).toEqual(stored);
    const outside = { temperatureOffset: -9, precipitationScale: 2 };
    expect(build(NO_ZONES, heights, outside).settings).toEqual({
      temperatureOffset: 0,
      precipitationScale: 1,
    });
  });

  it("builds a continent with no heights as flat", () => {
    const flat = build(NO_ZONES, null);
    expect(readPixel(flat.grid, at(0.25, 20.25)).height).toBe(0);
    expect(readPixel(flat.grid, at(100.25, 20.25)).height).toBe(SEA);
  });

  it("keeps the drawn map law: a coded pixel's stored year is already its zone's", () => {
    const rules: ZoneRule[] = TREWARTHA_CODES.map((code) => ({ system: "trewartha", code }));
    // Zones drawn from a world 3 °C warmer on one corner of the continent only, and from a colder one over the sea,
    // which no land reads: the warmth comes out right only if each place reads its own pixel's zone
    const zones = new Uint8Array(width * height);
    const corner = (lng: number, lat: number) => inBox(lng, lat, 10, 50, 10, 60);
    eachPixel((pixel, lng, lat) => {
      const sea = !land(lng, lat);
      if (!sea && !corner(lng, lat)) return;
      const source = sea ? at(lng > 0 ? 30.25 : -30.25, Math.abs(lat) % 45) : pixel;
      const shift = sea ? -3 : 3;
      const { temps, rains } = readPixel(plain.grid, source);
      const code = classifyMonths(
        "trewartha",
        temps.map((t) => t + shift),
        rains.map((r) => r * Math.exp(0.017 * shift)),
        lat < 0
      );
      zones[pixel] = 1 + rules.findIndex((rule) => rule.code === code);
    });
    const { grid, settings } = build({ grid: zones, rules });
    expect(settings.temperatureOffset).toBe(3);

    let coded = 0;
    let kept = 0;
    eachPixel((pixel, lng, lat) => {
      const rule = rules[zones[pixel]! - 1];
      if (!rule || !land(lng, lat)) return;
      const { temps, rains } = readPixel(grid, pixel);
      coded++;
      if (classifyMonths(rule.system, temps, rains, lat < 0) === rule.code) kept++;
    });
    expect(coded).toBeGreaterThan(5_000);
    expect(kept / coded).toBeGreaterThan(0.95);
  });
});
