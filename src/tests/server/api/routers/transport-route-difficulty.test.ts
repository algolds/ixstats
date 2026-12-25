/**
 * @jest-environment node
 *
 * A route's difficulty follows the ground it crosses: sampled evenly along the line, not only at its drawn points,
 * from the same heights a city gets; the sea counts as 0 m.
 */
jest.mock("~/env", () => ({ env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test" } }));
jest.mock("~/server/db", () => ({ db: {} }));
jest.mock("~/server/modules/maps/realm-dem", () => ({ realmDemReader: jest.fn() }));

import { computeRouteLengthAndDifficulty } from "~/server/api/routers/transport/routeMutations";
import { realmDemReader } from "~/server/modules/maps/realm-dem";
import { normalizeTerrainDifficulty, samplePolylinePoints } from "~/lib/maps/geo-math";

const reader = realmDemReader as jest.Mock;
const read = jest.fn();

/** An elevation model whose ground is `metres(lng, lat)`. */
const model = (metres: (lng: number, lat: number) => number) => {
  read.mockImplementation(async (lng: number, lat: number) => {
    const h = metres(lng, lat);
    return { metres: h, approximate: false, belowSea: h < 0 };
  });
  reader.mockResolvedValue(read);
};
const noModel = () => reader.mockResolvedValue(async () => null);

function fakeDb(bands: (lng: number) => object[] = () => [], bandRows = 0) {
  return {
    mapLayer: { count: jest.fn().mockResolvedValue(bandRows) },
    country: { findUnique: jest.fn().mockResolvedValue({ realmId: "r_eurth" }) },
    countryGeoProfile: { findUnique: jest.fn().mockResolvedValue({ terrainRoughness: 0.7 }) },
    $queryRawUnsafe: jest.fn(async (_sql: string, lng: number) => bands(lng)),
  };
}

const difficulty = async (coords: number[][], db = fakeDb()) =>
  (await computeRouteLengthAndDifficulty(db as never, coords, "k1")).terrainDifficulty;

/** A 2,500 m ridge across lng 5. */
const ridge = (lng: number) => (Math.abs(lng - 5) < 1 ? 2500 : 0);
const road = [
  [0, 0],
  [10, 0],
];

describe("route difficulty", () => {
  it("rates a two-point road for the mountain between its ends", async () => {
    model(ridge);
    reader.mockClear();
    expect(await difficulty(road)).toBe(0.5);
    expect(reader).toHaveBeenCalledTimes(1);
  });

  it("is 0 for a flat road", async () => {
    model(() => 300);
    expect(await difficulty(road)).toBe(0);
  });

  it("is 0 for a ferry, whatever the sea bed does", async () => {
    model((lng) => (lng < 5 ? -4000 : -100));
    expect(await difficulty(road)).toBe(0);
  });

  it("samples a route across 180° the short way", async () => {
    model((lng) => (Math.abs(lng) > 175 ? 0 : 3000));
    expect(
      await difficulty([
        [178, 0],
        [-178, 0],
      ])
    ).toBe(0);
    model((lng) => (Math.abs(Math.abs(lng) - 180) < 1 ? 1000 : 0));
    expect(
      await difficulty([
        [178, 0],
        [-178, 0],
      ])
    ).toBe(0.2);
  });

  it("reads the bands without an elevation model", async () => {
    noModel();
    const bands = (lng: number) => [
      {
        layerType: "altitudes",
        featureId: "b",
        properties: { "ixmap-subgroup": Math.abs(lng - 5) < 1 ? "Altitude-5" : "coastlines" },
      },
    ];
    // from the coastline band's middle (50 m) to 2,000-2,999 m (2,500 m)
    expect(await difficulty(road, fakeDb(bands))).toBe(0.49);
  });

  it("is 0 for a ferry on a realm with bands and no model", async () => {
    noModel();
    expect(await difficulty(road, fakeDb(undefined, 3))).toBe(0);
  });

  it("takes the nation's roughness on a realm with neither model nor bands", async () => {
    noModel();
    expect(await difficulty(road)).toBe(0.7);
  });

  it("takes the nation's roughness when the terrain can't be read", async () => {
    noModel();
    const db = fakeDb(undefined, 3);
    db.$queryRawUnsafe.mockRejectedValue(new Error("statement timeout"));
    expect(await difficulty(road, db)).toBe(0.7);
  });
});

describe("both directions", () => {
  const reversed = <T>(list: T[]) => [...list].reverse();

  it.each([
    ["uphill", [0, 1000, 2500], 0.5],
    ["a pass, the larger side", [0, 2000, 500], 0.4],
    ["flat", [700, 700, 700], 0],
    ["past 5,000 m", [6000, 0], 1],
  ])("rates %s the same as its reverse", (_name, heights, rated) => {
    expect(normalizeTerrainDifficulty(heights)).toBe(rated);
    expect(normalizeTerrainDifficulty(reversed(heights))).toBe(rated);
  });

  it("samples the same points, in reverse, of a bent line across 180°", () => {
    const line: [number, number][] = [
      [177.3, -4.1],
      [179.6, 1.7],
      [-176.2, 3.9],
    ];
    const there = samplePolylinePoints(line, 20);
    const back = reversed(samplePolylinePoints(reversed(line), 20));
    back.forEach(([lng, lat], i) => {
      expect(lng).toBeCloseTo(there[i]![0], 8);
      expect(lat).toBeCloseTo(there[i]![1], 8);
    });
  });

  it("rates a road drawn downhill like the same road drawn uphill", async () => {
    model((lng) => (lng < 5 ? 2000 : 0));
    expect(await difficulty(road)).toBe(0.4);
    expect(await difficulty(reversed(road))).toBe(0.4);
  });
});

describe("samplePolylinePoints", () => {
  it("spaces the points by distance along the line, both ends included", () => {
    const points = samplePolylinePoints(
      [
        [0, 0],
        [1, 0],
        [4, 0],
      ],
      5
    );
    expect(points.map(([lng]) => Number(lng.toFixed(6)))).toEqual([0, 1, 2, 3, 4]);
  });

  it("returns what it has when there is no line to walk", () => {
    expect(samplePolylinePoints([[1, 2]], 20)).toEqual([[1, 2]]);
    expect(samplePolylinePoints([], 20)).toEqual([]);
  });
});
