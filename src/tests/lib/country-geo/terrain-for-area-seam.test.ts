/** An area drawn across ±180° is asked of PostGIS as its two halves; one that doesn't cross is asked as it is. */
import type { PrismaClient } from "@prisma/client";
import type { Geometry, MultiPolygon, Polygon } from "geojson";
import { getTerrainForArea } from "~/lib/country-geo/base-layer-query";

async function asked(geometry: Geometry): Promise<Geometry> {
  const query = jest.fn().mockResolvedValue([]);
  await getTerrainForArea({ $queryRawUnsafe: query } as unknown as PrismaClient, geometry, "r1");
  return JSON.parse(query.mock.calls[0]![1] as string) as Geometry;
}

const box = (west: number, east: number): Polygon => ({
  type: "Polygon",
  coordinates: [
    [
      [west, 10],
      [east, 10],
      [east, 20],
      [west, 20],
      [west, 10],
    ],
  ],
});

/** Each part's west and east. */
const spans = (geometry: Geometry) =>
  (geometry as MultiPolygon).coordinates
    .map(([ring]) => {
      const lngs = ring!.map((p) => p[0]!);
      return [Math.min(...lngs), Math.max(...lngs)];
    })
    .sort((a, b) => a[0]! - b[0]!);

const HALVES = [
  [-180, -170],
  [175, 180],
];

it.each([
  ["past 180", box(175, 190)],
  ["past -180", box(-185, -170)],
  ["as a ring from 175 to -170", box(175, -170)],
])("splits an area written %s", async (_form, geometry) => {
  const got = spans(await asked(geometry));
  expect(got).toHaveLength(2);
  expect(got[0]![0]).toBe(-180);
  expect(got[1]![1]).toBe(180);
});

it("gives the two halves of the same area", async () => {
  expect(spans(await asked(box(175, 190)))).toEqual(HALVES);
});

it("moves an area wholly past 180 back into range", async () => {
  expect(await asked(box(185, 190))).toEqual(box(-175, -170));
});

it("asks for an area that doesn't cross exactly as drawn", async () => {
  const two: Geometry = {
    type: "MultiPolygon",
    coordinates: [box(-180, -170).coordinates, box(175, 180).coordinates],
  };
  for (const geometry of [box(-90, 90), box(170, 180), two]) {
    expect(await asked(geometry)).toEqual(geometry);
  }
});
