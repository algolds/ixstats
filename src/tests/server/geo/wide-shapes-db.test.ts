/** @jest-environment node */
/**
 * A stored shape across 180° or round a pole, read by real PostGIS as the border checks, terrain and pin queries read
 * it. Read only, on shapes given in the query. Runs only with TILES_DB_URL set (the clone database).
 */
import type { PrismaClient } from "@prisma/client";
import type { Position } from "geojson";
import { splitAtSeam } from "~/lib/maps/editor/building-geom-ops";
import { polygonPlanarArea } from "~/lib/maps/ring-assembly";
import { unwrappedGeom } from "~/lib/maps/wide-shapes";
import { createPrismaClient } from "~/server/prisma-client";

const url = process.env.TILES_DB_URL;
const run = url ? describe : describe.skip;

const lngs = Array.from({ length: 37 }, (_, i) => -180 + i * 10);
const coast: Position[] = lngs.map((lng) => [lng, -65 + 5 * Math.sin(lng / 20)]);
const start = coast[0]!;

run("a wide shape read by PostGIS", () => {
  let db: PrismaClient;
  beforeAll(() => {
    db = createPrismaClient({ url: url! });
  });
  afterAll(() => db.$disconnect());

  const read = async (ring: Position[], [lng, lat]: Position) => {
    const json = JSON.stringify({ type: "Polygon", coordinates: [ring] });
    const [row] = await db.$queryRawUnsafe<Array<{ area: number; holds: boolean }>>(
      `SELECT ST_Area(g) AS area, ST_Covers(g, ST_SetSRID(ST_MakePoint($2::float8, $3::float8), 4326)) AS holds
       FROM (SELECT ${unwrappedGeom("n")} AS g
         FROM (SELECT $1::jsonb AS geometry, ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS geom_postgis) n) t`,
      json,
      lng,
      lat
    );
    return row!;
  };

  it.each<[string, Position[]]>([
    [
      "with points along the pole",
      [...coast, ...[...lngs].reverse().map((lng) => [lng, -90]), start],
    ],
    ["closed by one edge along the pole", [...coast, [180, -90], [-180, -90], start]],
    ["drawn as a box", [[-180, -90], [180, -90], [180, -65], [-180, -65], [-180, -90]]], // prettier-ignore
  ])("keeps a band round a pole whole, %s", async (_form, ring) => {
    const { area, holds } = await read(ring, [-60, -80]);
    expect(area).toBeCloseTo(polygonPlanarArea([ring]), 3);
    expect(holds).toBe(true);
  });

  it.each<[string, Position[]]>([
    ["jumping from 179 to -179", [[179, 0], [-179, 0], [-179, 4], [179, 4], [179, 0]]], // prettier-ignore
    ["with its own points on 180°", [[179, 0], [180, 0], [-180, 0], [-179, 0], [-179, 4], [-180, 4], [180, 4], [179, 4], [179, 0]]], // prettier-ignore
  ])("splits a shape across 180° as the editor does, %s", async (_form, ring) => {
    const split = splitAtSeam({ type: "Polygon", coordinates: [ring] });
    expect(split.type).toBe("MultiPolygon");
    const { area, holds } = await read(ring, [-179.5, 2]);
    expect(area).toBeCloseTo(8, 6);
    expect(holds).toBe(true);
    expect((await read(ring, [0, 2])).holds).toBe(false);
  });
});
