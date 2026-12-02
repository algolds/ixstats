/** @jest-environment node */
jest.mock("~/lib/country-geo", () => ({
  syncCountryGeometryFromMapLayer: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("~/server/shared/map-invalidation", () => ({
  invalidateRealmMap: jest.fn().mockResolvedValue(1),
}));
jest.mock("~/server/modules/maps/map-import.jobs", () => ({
  kickMapImports: jest.fn(),
}));
jest.mock("~/lib/cache", () => ({
  ...jest.requireActual("~/lib/cache"),
  invalidateCache: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("~/lib/maps/map-update-bus", () => ({
  broadcastMapUpdate: jest.fn(),
}));

import type { PrismaClient } from "@prisma/client";
import type { Polygon } from "geojson";
import {
  createNationShape,
  deleteNationShape,
  editRealmCoastline,
  generateTerrainInArea,
  getTerrainUpdateStatus,
  inspectNationShapeDeletion,
  recolorNationShape,
  transformSelectedNations,
} from "~/server/modules/maps/map-building";
import {
  createRealmLake,
  createRealmRiver,
  createRealmRoute,
  deleteRealmRiver,
  listRealmWaterAndRoutes,
} from "~/server/modules/maps/realm-water-routes";

const rect = (x0: number, y0: number, x1: number, y1: number): Polygon => ({
  type: "Polygon",
  coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]],
});

function makeFakeDb() {
  let seq = 0;
  const idOf = (p: string) => `${p}_${++seq}`;

  const mapLayers = new Map<string, Record<string, unknown>>([
    [
      "bg_1",
      {
        id: "bg_1",
        realmId: "r_1",
        layerType: "background",
        featureId: "continent_1",
        geometry: rect(0, 0, 20, 20),
        properties: {},
        isActive: true,
      },
    ],
    [
      "pol_1",
      {
        id: "pol_1",
        realmId: "r_1",
        layerType: "political",
        featureId: "caphiria",
        displayName: "Caphiria",
        countryId: "c_1",
        geometry: rect(2, 2, 12, 12),
        properties: { fill: "#336699" },
        country: { name: "Caphiria" },
        isActive: true,
      },
    ],
  ]);

  const subdivisions = new Map<string, Record<string, unknown>>([
    [
      "sub_1",
      {
        id: "sub_1",
        countryId: "c_1",
        name: "East Province",
        geometry: rect(6, 2, 12, 12),
      },
    ],
  ]);

  const cities = new Map<string, Record<string, unknown>>([
    ["city_1", { id: "city_1", countryId: "c_1", subdivisionId: "sub_1", name: "Aurelia" }],
  ]);
  const pois = new Map<string, Record<string, unknown>>([
    ["poi_1", { id: "poi_1", countryId: "c_1", subdivisionId: "sub_1", name: "Old Lighthouse" }],
  ]);
  const peaks = new Map<string, Record<string, unknown>>();
  const storyPins = new Map<string, Record<string, unknown>>();
  const rivers = new Map<string, Record<string, unknown>>();
  const lakes = new Map<string, Record<string, unknown>>();
  const routes = new Map<string, Record<string, unknown>>();
  const jobs: Array<Record<string, unknown>> = [];
  const logs: Array<Record<string, unknown>> = [];

  const matches = (row: Record<string, unknown>, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (v === undefined) return true;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const cond = v as Record<string, unknown>;
        if ("in" in cond) return (cond.in as unknown[]).includes(row[k]);
      }
      return row[k] === v;
    });

  const makeStore = (map: Map<string, Record<string, unknown>>, prefix: string) => ({
    findMany: async ({ where }: { where?: Record<string, unknown> } = {}) =>
      [...map.values()].filter((r) => matches(r, where)),
    findFirst: async ({ where }: { where?: Record<string, unknown> } = {}) =>
      [...map.values()].find((r) => matches(r, where)) ?? null,
    findUnique: async ({ where }: { where: { id: string } }) => map.get(where.id) ?? null,
    count: async ({ where }: { where?: Record<string, unknown> } = {}) =>
      [...map.values()].filter((r) => matches(r, where)).length,
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const id = idOf(prefix);
      const row = { id, ...data };
      map.set(id, row);
      return row;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const next = { ...map.get(where.id)!, ...data };
      map.set(where.id, next);
      return next;
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      let count = 0;
      for (const [id, r] of map) {
        if (matches(r, where)) {
          map.set(id, { ...r, ...data });
          count++;
        }
      }
      return { count };
    },
    delete: async ({ where }: { where: { id: string } }) => {
      const cur = map.get(where.id);
      map.delete(where.id);
      return cur;
    },
    deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
      let count = 0;
      for (const [id, r] of map) {
        if (matches(r, where)) {
          map.delete(id);
          count++;
        }
      }
      return { count };
    },
  });

  const db: Record<string, unknown> = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
    realm: { findUnique: async () => ({ id: "r_1", settings: null }) },
    mapLayer: makeStore(mapLayers, "ml"),
    subdivision: makeStore(subdivisions, "sub"),
    city: makeStore(cities, "city"),
    pointOfInterest: makeStore(pois, "poi"),
    peak: makeStore(peaks, "pk"),
    storyPin: makeStore(storyPins, "pin"),
    namedRiver: makeStore(rivers, "riv"),
    namedLake: makeStore(lakes, "lak"),
    transportRoute: makeStore(routes, "rt"),
    mapImportJob: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        jobs.find((j) => matches(j, where)) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: idOf("job"), status: "queued", progress: 0, ...data };
        jobs.push(row);
        return row;
      },
    },
    mapChangeLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: idOf("log"), ...data };
        logs.push(row);
        return row;
      },
    },
  };

  return { db: db as unknown as PrismaClient, mapLayers, subdivisions, cities, pois, rivers, lakes, routes, jobs, logs };
}

describe("Batch 3 server world-building operations", () => {
  it("creates a new nation shape, recolours it, and transforms selected nations", async () => {
    const { db, mapLayers, logs } = makeFakeDb();
    const created = await createNationShape(db, "r_1", "u_admin", {
      name: "Valenholm",
      geometry: rect(12.05, 2, 18, 12),
      fillColor: "#22aa88",
    });
    expect(created.displayName).toBe("Valenholm");

    const recolored = await recolorNationShape(db, "r_1", created.featureId, "#ff5500", "u_admin");
    expect(recolored?.fillColor).toBe("#ff5500");

    const tx = await transformSelectedNations(db, "r_1", "u_admin", {
      featureIds: ["caphiria", created.featureId],
      translateLng: 1,
      translateLat: 0,
      rotateDeg: 0,
      scaleFactor: 1,
    });
    expect(tx.transformedNations).toBe(2);
    expect(tx.transformedRegions).toBe(1);
    expect(mapLayers.size).toBe(3);
    expect(logs.map((l) => l.kind)).toEqual(["nation-created", "shape", "area-transform"]);
  });

  it("inspects and deletes a nation shape: removes shape+regions, unlinks places, keeps country, one History entry", async () => {
    const { db, mapLayers, subdivisions, cities, pois, logs } = makeFakeDb();
    const preview = await inspectNationShapeDeletion(db, "r_1", "caphiria");
    expect(preview).toMatchObject({
      regionCount: 1,
      cities: [{ id: "city_1", name: "Aurelia" }],
      pois: [{ id: "poi_1", name: "Old Lighthouse" }],
    });

    const res = await deleteNationShape(db, "r_1", "caphiria", "u_admin");
    expect(res).toMatchObject({
      deletedRegions: 1,
      unlinkedCount: 2,
      countryPreserved: true,
    });
    expect(mapLayers.has("pol_1")).toBe(false);
    expect(subdivisions.size).toBe(0);
    // Cities & POIs remain, unlinked from the deleted region
    expect(cities.get("city_1")?.subdivisionId).toBeNull();
    expect(pois.get("poi_1")?.subdivisionId).toBeNull();
    expect(logs).toHaveLength(1);
    expect(logs[0]?.kind).toBe("nation-shape-deleted");
  });

  it("edits coastline, clips nations & regions, queues background terrain rebuild, and generates local terrain", async () => {
    const { db, jobs, logs } = makeFakeDb();
    const coast = await editRealmCoastline(db, "r_1", "u_admin", {
      operation: "cut",
      geometry: rect(8, 0, 22, 22),
    });
    expect(coast.clippedNations).toBe(1);
    expect(coast.clippedRegions).toBe(1);
    expect(coast.terrainUpdating).toBe(true);
    expect(jobs).toHaveLength(1);

    const status = await getTerrainUpdateStatus(db, "r_1");
    expect(status.updating).toBe(true);

    const terrain = await generateTerrainInArea(db, "r_1", "u_admin", {
      areaGeometry: rect(1, 1, 7, 7),
      seed: 77,
      reliefStrength: 0.7,
      mountainChains: 2,
      surroundingElevationM: 150,
    });
    expect(terrain.bandCount).toBeGreaterThan(0);
    expect(logs.map((l) => l.kind)).toEqual(["coastline", "terrain-area"]);
  });

  it("manages realm-owned border-crossing rivers, lakes, and routes", async () => {
    const { db, logs } = makeFakeDb();
    const riv = await createRealmRiver(db, "r_1", "u_admin", {
      name: "Great Frontier River",
      geometry: { type: "LineString", coordinates: [[0, 0], [5, 5]] },
    });
    await createRealmLake(db, "r_1", "u_admin", {
      name: "Shared Inland Sea",
      geometry: rect(1, 1, 3, 3),
    });
    await createRealmRoute(db, "r_1", "u_admin", {
      name: "Trans-Continental Rail",
      routeType: "rail",
      geometry: { type: "LineString", coordinates: [[0, 2], [10, 2]] },
    });

    const list = await listRealmWaterAndRoutes(db, "r_1");
    expect(list.rivers).toHaveLength(1);
    expect(list.lakes).toHaveLength(1);
    expect(list.routes).toHaveLength(1);

    expect(await deleteRealmRiver(db, "r_1", riv.id, "u_admin")).toBe(true);
    expect(logs.map((l) => l.kind)).toEqual(["realm-river", "realm-lake", "realm-route", "realm-river"]);
  });
});
