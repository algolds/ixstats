/**
 * @jest-environment node
 *
 * A new city's height: what "What's here" shows (the realm's elevation model), else the middle of the highest altitude
 * band; a typed height wins, an edit keeps the old one, the sea bed is never saved, and the editor's terrain sample
 * gives the number a save stores.
 */
jest.mock("~/env", () => ({ env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test" } }));
jest.mock("~/server/db", () => ({ db: {} }));
jest.mock("~/server/modules/maps/realm-dem", () => ({ realmDemReader: jest.fn() }));
jest.mock("~/lib/maps/geo-validation", () => ({
  snapPointToCountryBorder: jest.fn(async (_db: object, _id: string, lng: number, lat: number) => [
    lng,
    lat,
  ]),
  validatePointContainment: jest.fn(),
}));

import { createCallerFactory } from "~/server/api/trpc";
import { countryGeoRouter } from "~/server/api/routers/countryGeo";
import { upsertCity } from "~/lib/country-geo/upsert";
import { getTerrainAtPoint } from "~/lib/country-geo/base-layer-query";
import { groundHeightsReader, groundReader } from "~/server/modules/maps/ground-height";
import { realmDemReader } from "~/server/modules/maps/realm-dem";

const reader = realmDemReader as jest.Mock;

/** The realm's elevation model reads `metres` everywhere; undefined for a realm with none. */
const model = (metres?: number) =>
  reader.mockResolvedValue(async () =>
    metres === undefined ? null : { metres, approximate: false, belowSea: metres < 0 }
  );

const band = (properties: Record<string, unknown>) => ({
  layerType: "altitudes",
  featureId: "b",
  properties,
});
/** As Ixnay draws them: no stored heights, only the subgroup. 2000-2999 m. */
const MOUNTAIN = band({ "ixmap-subgroup": "Altitude-5" });

function fakeDb(bands: object[] = []) {
  const city = { id: "c1", name: "Port", subdivisionId: null, coordinates: [1, 2] };
  return {
    city: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue(city),
      findUnique: jest.fn().mockResolvedValue(city),
      update: jest.fn().mockResolvedValue(city),
      updateMany: jest.fn(),
      aggregate: jest.fn().mockResolvedValue({ _sum: {} }),
    },
    subdivision: { updateMany: jest.fn() },
    nationalIdentity: { upsert: jest.fn(), update: jest.fn() },
    country: { findUnique: jest.fn().mockResolvedValue({ realmId: "r_eurth" }) },
    realm: { findUnique: jest.fn().mockResolvedValue({ id: "r_eurth" }) },
    policy: { create: jest.fn().mockResolvedValue({}) },
    $queryRawUnsafe: jest.fn(async (sql: string) => (sql.includes("'altitudes'") ? bands : [])),
    $executeRawUnsafe: jest.fn(),
  };
}

async function saved(db: ReturnType<typeof fakeDb>, extra: object = {}) {
  const data = { name: "Port", coordinates: [1, 2], ...extra };
  await upsertCity(db, "k1", data, groundReader(db as never, "r_eurth"));
  return db.city.create.mock.calls[0][0].data.elevation;
}

describe("a new city's height", () => {
  it.each([
    ["the elevation model, over the bands", 1234, [MOUNTAIN], 1234],
    ["the band's middle without a model, its range from the zone", undefined, [MOUNTAIN], 2500],
    ["the stored range's middle", undefined, [band({ elevationMin: 10, elevationMax: 30 })], 20],
    ["nothing with neither", undefined, [], null],
    ["nothing from a land-only band", undefined, [band({ zoneId: "land", fill: "#a8c995" })], null],
    ["0 under a harbour the model has as shallow sea", -30, [band({ fill: "#a8c995" })], 0],
    ["0 off the bands below sea level", -4000, [], 0],
    [
      "the depth where a band says the land lies low",
      -300,
      [band({ elevationMin: -400, elevationMax: 0 })],
      -300,
    ],
    [
      "the depth where any band there, not only the highest, lies low",
      -300,
      [band({ elevationMin: -400, elevationMax: 0 }), band({ elevationMin: 0, elevationMax: 99 })],
      -300,
    ],
  ])("is %s", async (_case, metres, bands, expected) => {
    model(metres as number | undefined);
    expect(await saved(fakeDb(bands as object[]))).toBe(expected);
  });

  it("is the one typed, 0 included", async () => {
    model(1234);
    expect(await saved(fakeDb(), { elevation: 0 })).toBe(0);
  });

  it("is left alone when a city is only edited", async () => {
    model(1234);
    const db = fakeDb();
    db.city.findFirst.mockResolvedValue({ id: "c1", elevation: 7 });
    const data = { id: "c1", name: "Port", coordinates: [1, 2] };
    await upsertCity(db, "k1", data, groundReader(db as never, "r_eurth"));
    expect(db.city.update.mock.calls[0][0].data).not.toHaveProperty("elevation");
    expect(db.city.create).not.toHaveBeenCalled();
  });

  it.each([
    ["with a model", 1234, 1],
    ["at sea", -30, 2],
    ["with bands only", undefined, 3],
  ])("is what the terrain sample shows (%s)", async (_case, metres, lng) => {
    model(metres); // each case its own point: the sample is cached by input
    const sample = await createCallerFactory(countryGeoRouter)({
      db: fakeDb([MOUNTAIN]),
      user: null,
      auth: null,
      rateLimitIdentifier: "test",
      headers: new Headers(),
    } as never).sampleTerrainAt({ lng, lat: 2, realm: "eurth" });
    expect(sample?.height).toBe(await saved(fakeDb([MOUNTAIN])));
    expect(sample).toMatchObject({ elevationMin: 2000, elevationMax: 2999 });
  });
});

it("names a band's zone when the row only has a subgroup, as Ixnay's do", async () => {
  const sample = await getTerrainAtPoint(fakeDb([MOUNTAIN]) as never, 1, 2, "r_eurth");
  expect(sample.elevationZone?.zoneName).toBe("Mid Mountains");
});

describe("groundHeightsReader", () => {
  it("reads the realm's model once for however many points", async () => {
    model(5);
    reader.mockClear();
    expect(
      await groundHeightsReader(
        fakeDb() as never,
        "r_eurth"
      )([
        [1, 2],
        [3, 4],
      ])
    ).toEqual([5, 5]);
    expect(reader).toHaveBeenCalledTimes(1);
  });
});
