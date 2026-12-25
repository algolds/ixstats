import { CLIMATE_GRID, CLIMATE_SEA, type DrawnZones } from "~/lib/worldgen/climate-grid";
import { findMisfits } from "~/lib/worldgen/climate-misfits";

const { width, height, values } = CLIMATE_GRID;

/** A 1° square by its west and south edges, its yearly temperature and monthly rain, and the zone drawn on it. */
type Square = readonly [west: number, south: number, temp: number, rain: number, code: string];

function world(squares: Square[]) {
  const grid = new Int16Array(width * height * values);
  for (let at = values - 1; at < grid.length; at += values) grid[at] = CLIMATE_SEA;
  const codes = [...new Set(squares.map((square) => square[4]))];
  const zones: DrawnZones = {
    grid: new Uint8Array(width * height),
    rules: codes.map((code) => ({ system: "trewartha", code })),
  };
  for (const [west, south, temp, rain, code] of squares) {
    for (let y = (90 - south - 1) * 2; y < (90 - south) * 2; y++) {
      for (let x = (west + 180) * 2; x < (west + 181) * 2; x++) {
        const pixel = y * width + x;
        zones.grid[pixel] = codes.indexOf(code) + 1;
        const from = pixel * values;
        grid.fill(temp * 10, from, from + 12);
        grid.fill(rain, from + 12, from + 24);
        grid[from + 24] = 0;
      }
    }
  }
  return { grid, zones };
}

const find = (squares: Square[], radiusKm = 6371) => {
  const { grid, zones } = world(squares);
  return findMisfits(grid, zones, radiusKm);
};

describe("finding the misfits", () => {
  it("leaves out a zone the model meets or nearly meets", () => {
    expect(find([[0, 0, 26, 220, "Ar"]])).toEqual([]);
    // A little too cool for a rainforest: a short blend
    expect(find([[0, 0, 16, 220, "Ar"]])).toEqual([]);
  });

  it("joins neighbours of one zone and reason only", () => {
    const places = find([
      [0, 0, -30, 60, "Dc"],
      [1, 0, -30, 60, "Dc"],
      // Same reason, another zone
      [2, 0, -30, 60, "Ar"],
      // Same zone as the first, another reason
      [0, 1, 40, 60, "Dc"],
    ]);
    expect(places.map((place) => [place.code, place.reason])).toEqual([
      ["Dc", "colder"],
      ["Ar", "colder"],
      ["Dc", "warmer"],
    ]);
  });

  it("joins corner to corner, also across 180°, and never over a pole", () => {
    const cold = (west: number, south: number): Square => [west, south, -20, 10, "Ar"];
    expect(find([cold(0, 0), cold(1, 1), cold(2, 0)])).toHaveLength(1);
    expect(find([cold(179, 0), cold(-180, 1)])).toHaveLength(1);
    expect(find([cold(-180, 0), cold(179, 1)])).toHaveLength(1);
    expect(find([cold(0, 0), cold(2, 1)])).toHaveLength(2);
    // The two sides of a pole, and the two poles
    expect(find([cold(0, 89), cold(-180, 89)])).toHaveLength(2);
    expect(find([cold(0, 89), cold(0, -90)])).toHaveLength(2);
  });

  it("puts the point on the group's own land, not in the gap its middle falls in", () => {
    // A U shape: its middle is the empty square at 1°E 1°N
    const arms: Square[] = [
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
      [2, 1],
      [0, 2],
      [2, 2],
    ].map(([west, south]) => [west!, south!, -20, 10, "Ar"]);
    const [place, ...others] = find(arms);
    expect(others).toEqual([]);
    expect(
      arms.some(
        ([west, south]) => Math.floor(place!.lng) === west && Math.floor(place!.lat) === south
      )
    ).toBe(true);
  });

  it("scales the area to the planet and keeps the same id and order", () => {
    const squares: Square[] = [
      [40, 0, -20, 10, "Ar"],
      [10, 0, -20, 10, "Ar"],
    ];
    const places = find(squares);
    expect(places.map((place) => Math.round(place.lng))).toEqual([10, 40]);
    expect(find(squares.slice().reverse())).toEqual(places);
    const small = find(squares, 6371 / 2);
    expect(small.map((place) => place.id)).toEqual(places.map((place) => place.id));
    expect(small[0]!.areaKm2 / places[0]!.areaKm2).toBeCloseTo(0.25, 1);
  });
});
