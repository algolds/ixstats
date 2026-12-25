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
import { ELEVATION_ZONES } from "~/lib/maps/elevation-config";
import {
  applyContinentPatch,
  createNationShape,
  deleteNationShape,
  editRealmCoastline,
  generateTerrainInArea,
  getTerrainUpdateStatus,
  inspectNationShapeDeletion,
  queueTerrainRebuild,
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
        if ("notIn" in cond) return !(cond.notIn as unknown[]).includes(row[k]);
      }
      return row[k] === v;
    });

  // updatedAt as Prisma's @updatedAt keeps it: a version that moves with every write
  let clock = 0;
  const stamped = <T extends object>(row: T) => ({ ...row, updatedAt: new Date(++clock) });
  for (const [id, row] of mapLayers) mapLayers.set(id, stamped(row));
  for (const [id, row] of subdivisions) subdivisions.set(id, stamped(row));
  for (const [id, row] of cities) cities.set(id, stamped(row));
  for (const [id, row] of pois) pois.set(id, stamped(row));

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
      const row = stamped({ id, ...data });
      map.set(id, row);
      return row;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const next = stamped({ ...map.get(where.id)!, ...data });
      map.set(where.id, next);
      return next;
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      let count = 0;
      for (const [id, r] of map) {
        if (matches(r, where)) {
          map.set(id, stamped({ ...r, ...data }));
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

  /** Runs as a tool's transaction starts: after it read the map, before it writes. */
  const hooks: { beforeWrite?: () => void } = {};
  const db: Record<string, unknown> = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      hooks.beforeWrite?.();
      return fn(db);
    },
    // SELECT id, "updatedAt" FROM <table> WHERE id = ANY(<ids>) ... FOR UPDATE
    $queryRaw: async (_sql: TemplateStringsArray, table: { sql: string }, ids: string[]) => {
      const tables: Record<string, typeof mapLayers> = {
        map_layers: mapLayers,
        subdivisions,
        cities,
        points_of_interest: pois,
      };
      return ids.flatMap((id) => {
        const row = tables[table.sql]?.get(id);
        return row ? [{ id, updatedAt: row.updatedAt }] : [];
      });
    },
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
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        jobs.filter((j) => matches(j, where)),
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

  return { db: db as unknown as PrismaClient, hooks, mapLayers, subdivisions, cities, pois, rivers, lakes, routes, jobs, logs };
}

describe("Batch 3 server world-building operations", () => {
  it("creates a new nation shape and transforms selected nations", async () => {
    const { db, mapLayers, logs } = makeFakeDb();
    const created = await createNationShape(db, "r_1", "u_admin", {
      name: "Valenholm",
      geometry: rect(12.05, 2, 18, 12),
      fillColor: "#22aa88",
    });
    expect(created.displayName).toBe("Valenholm");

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
    expect(logs.map((l) => l.kind)).toEqual(["nation-created", "area-transform"]);
  });

  it("cuts a drawn nation to the coast, and refuses one drawn all at sea", async () => {
    const { db, mapLayers } = makeFakeDb();
    const created = await createNationShape(db, "r_1", "u_admin", {
      name: "Seaward",
      geometry: rect(15, 14, 30, 18),
      snapToleranceDeg: 0,
    });
    const row = [...mapLayers.values()].find((r) => r.featureId === created.featureId)!;
    const lngs = (row.geometry as Polygon).coordinates[0]!.map((p) => p[0]!);
    expect(Math.max(...lngs)).toBeCloseTo(20);
    await expect(
      createNationShape(db, "r_1", "u_admin", {
        name: "Atlantis",
        geometry: rect(40, 40, 45, 45),
        snapToleranceDeg: 0,
      })
    ).rejects.toThrow("all at sea");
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
    // The relief, then the climate that is worked out from the same heights
    expect(jobs[0]!.options).toEqual({ steps: ["relief", "climate"], dryRun: false });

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

  it("seeds canonical zone_0 altitudes on add-island and clips physical layers + recomputes areaSqKm on cut while preserving stranded cities", async () => {
    const { db, mapLayers, subdivisions, cities } = makeFakeDb();
    // Seed physical layers overlapping Caphiria (x=2..12, y=2..12)
    mapLayers.set("alt_1", {
      id: "alt_1",
      realmId: "r_1",
      layerType: "altitudes",
      featureId: "alt_low",
      geometry: rect(0, 0, 20, 20),
      properties: { zone: "zone_0" },
      isActive: true,
      updatedAt: new Date(0),
    });
    mapLayers.set("clim_1", {
      id: "clim_1",
      realmId: "r_1",
      layerType: "climate",
      featureId: "clim_cf",
      geometry: rect(0, 0, 20, 20),
      properties: { code: "Cf" },
      isActive: true,
      updatedAt: new Date(0),
    });
    mapLayers.set("riv_1", {
      id: "riv_1",
      realmId: "r_1",
      layerType: "rivers",
      featureId: "riv_main",
      geometry: { type: "LineString", coordinates: [[2, 5], [16, 5]] },
      properties: { name: "Main River" },
      isActive: true,
      updatedAt: new Date(0),
    });
    mapLayers.set("lake_1", {
      id: "lake_1",
      realmId: "r_1",
      layerType: "lakes",
      featureId: "lake_east",
      geometry: rect(12, 4, 16, 8),
      properties: { name: "East Lake" },
      isActive: true,
      updatedAt: new Date(0),
    });

    // Add an offshore island -> seeds canonical ELEVATION_ZONES[0] altitude row
    await editRealmCoastline(db, "r_1", "u_admin", {
      operation: "add-island",
      geometry: rect(30, 0, 34, 4),
    });
    const seededZone0 = [...mapLayers.values()].find(
      (r) => r.layerType === "altitudes" && r.id !== "alt_1" && r.isActive === true
    );
    expect(seededZone0).toBeDefined();
    expect(seededZone0?.properties).toMatchObject({
      zone: ELEVATION_ZONES[0]!.zoneId,
      elevationMin: ELEVATION_ZONES[0]!.elevationMin,
      elevationMax: ELEVATION_ZONES[0]!.elevationMax,
      fill: ELEVATION_ZONES[0]!.color,
    });

    // Cut eastern half (x=8..22) -> clips altitudes, climate, rivers, deletes submerged lake, recomputes Subdivision.areaSqKm, preserves cities
    await editRealmCoastline(db, "r_1", "u_admin", {
      operation: "cut",
      geometry: rect(8, -1, 22, 22),
    });
    const altAfter = mapLayers.get("alt_1")?.geometry as Polygon;
    expect(Math.max(...altAfter.coordinates[0]!.map((p) => p[0]!))).toBeCloseTo(8, 3);
    const climAfter = mapLayers.get("clim_1")?.geometry as Polygon;
    expect(Math.max(...climAfter.coordinates[0]!.map((p) => p[0]!))).toBeCloseTo(8, 3);
    const rivAfter = mapLayers.get("riv_1")?.geometry as { type: string; coordinates: number[][] };
    expect(Math.max(...rivAfter.coordinates.map((p) => p[0]!))).toBeCloseTo(8, 3);
    expect(mapLayers.has("lake_1")).toBe(false);
    expect(typeof subdivisions.get("sub_1")?.areaSqKm).toBe("number");
    expect((subdivisions.get("sub_1")?.areaSqKm as number) > 0).toBe(true);
    // Stranded city is preserved (never silently deleted)
    expect(cities.has("city_1")).toBe(true);
  });

  it("transformSelectedNations moves physical layers with includeLandAndTerrain, recomputes areaSqKm, and blocks overlap unless allowOverlap is true", async () => {
    const { db, mapLayers, subdivisions } = makeFakeDb();
    mapLayers.set("pol_2", {
      id: "pol_2",
      realmId: "r_1",
      layerType: "political",
      featureId: "neighbor",
      displayName: "Neighbor",
      countryId: "c_2",
      geometry: rect(14, 2, 19, 12),
      properties: { fill: "#aa4433" },
      country: { name: "Neighbor" },
      isActive: true,
      updatedAt: new Date(0),
    });
    mapLayers.set("alt_move", {
      id: "alt_move",
      realmId: "r_1",
      layerType: "altitudes",
      featureId: "alt_caph",
      geometry: rect(3, 3, 11, 11),
      properties: { zone: "zone_1" },
      isActive: true,
      updatedAt: new Date(0),
    });

    // Moving Caphiria +5° East collides with unselected Neighbor (x=14..19) -> rejected by default
    await expect(
      transformSelectedNations(db, "r_1", "u_admin", {
        featureIds: ["caphiria"],
        translateLng: 5,
        translateLat: 0,
        rotateDeg: 0,
        scaleFactor: 1,
      })
    ).rejects.toThrow(/overlap/i);

    // Moving Caphiria -5° West into clear space moves underlying altitude + recomputes Subdivision.areaSqKm
    const moved = await transformSelectedNations(db, "r_1", "u_admin", {
      featureIds: ["caphiria"],
      translateLng: -5,
      translateLat: 0,
      rotateDeg: 0,
      scaleFactor: 1,
      includeLandAndTerrain: true,
    });
    expect(moved.transformedNations).toBe(1);
    expect(typeof subdivisions.get("sub_1")?.areaSqKm).toBe("number");
    const movedAlts = [...mapLayers.values()].filter(
      (r) => r.layerType === "altitudes" && r.isActive === true
    );
    const minAltLng = Math.min(
      ...movedAlts.flatMap((r) => {
        const g = r.geometry as Polygon;
        return g.coordinates[0]!.map((p) => p[0]!);
      })
    );
    expect(minAltLng).toBeLessThan(0);

    // Explicitly passing allowOverlap=true permits overlap
    const forced = await transformSelectedNations(db, "r_1", "u_admin", {
      featureIds: ["caphiria"],
      translateLng: 16,
      translateLat: 0,
      rotateDeg: 0,
      scaleFactor: 1,
      allowOverlap: true,
    });
    expect(forced.transformedNations).toBe(1);
  });

  it("applyContinentPatch expands a claimed realm in open ocean as one revertable MapChangeLog entry and refuses claimed-nation overlap", async () => {
    const { db, mapLayers, logs } = makeFakeDb();
    const beforeClaimed = JSON.stringify(mapLayers.get("pol_1"));

    // Overlapping existing claimed nation Caphiria (x=2..12, y=2..12) is rejected
    await expect(
      applyContinentPatch(db, "r_1", "u_admin", {
        areaGeometry: rect(4, 4, 16, 16),
        mode: "new-continent",
        seed: 42,
        cellCount: 2500,
      })
    ).rejects.toThrow(/claimed nation/i);

    // Drawing in open ocean (x=40..75, y=-15..20) creates landmass + canonical altitudes in ONE log entry
    const res = await applyContinentPatch(db, "r_1", "u_admin", {
      areaGeometry: rect(40, -15, 75, 20),
      mode: "new-continent",
      seed: 4242,
      continentName: "Aurelia Nova",
      includeClimate: true,
      includeRivers: true,
      includeLakes: true,
      cellCount: 2500,
    });
    expect(res.stats.landFeatures).toBeGreaterThan(0);
    expect(res.stats.altitudeBands).toBeGreaterThan(0);
    // Existing claimed nation Caphiria is untouched
    expect(JSON.stringify(mapLayers.get("pol_1"))).toBe(beforeClaimed);
    // Single revertable MapChangeLog entry
    expect(logs).toHaveLength(1);
    expect(logs[0]?.kind).toBe("continent-created");
  });

  it("editRealmCoastline blocks erasing a whole nation shape without map_delete_shape and skips terrain rebuild in drafts", async () => {
    const { db, jobs } = makeFakeDb();
    // Cutting the entire Caphiria shape (2..12) when canDeleteShape=false must throw FORBIDDEN
    await expect(
      editRealmCoastline(
        db,
        "r_1",
        "u_officer",
        { operation: "cut", geometry: rect(0, 0, 15, 15) },
        { canDeleteShape: false }
      )
    ).rejects.toThrow(/Delete nation shapes/i);
    expect(jobs).toHaveLength(0);

    // Inside a map_draft realm, terrain rebuilds are not queued
    const draftDb = makeFakeDb();
    (draftDb.db as unknown as { realm: { findUnique: jest.Mock } }).realm.findUnique = jest.fn(
      async () => ({ id: "r_1", status: "map_draft", settings: null })
    );
    const res = await generateTerrainInArea(draftDb.db, "r_1", "u_admin", {
      areaGeometry: rect(2, 2, 10, 10),
      seed: 9,
      reliefStrength: 0.6,
      mountainChains: 1,
      surroundingElevationM: 100,
    });
    expect(res.terrainUpdating).toBe(false);
    expect(draftDb.jobs).toHaveLength(0);
  });
});

describe("building tools on shapes across ±180°", () => {
  /** 170°E to 170°W in one ring that jumps the seam. */
  const seamNation: Polygon = {
    type: "Polygon",
    coordinates: [[[170, 0], [-170, 0], [-170, 10], [170, 10], [170, 0]]],
  };
  const seamRegion: Polygon = {
    type: "Polygon",
    coordinates: [[[175, 2], [-175, 2], [-175, 8], [175, 8], [175, 2]]],
  };

  function seamDb() {
    const fake = makeFakeDb();
    fake.mapLayers.set("pol_1", { ...fake.mapLayers.get("pol_1")!, geometry: seamNation });
    fake.mapLayers.set("bg_1", { ...fake.mapLayers.get("bg_1")!, geometry: seamNation });
    fake.subdivisions.set("sub_1", { ...fake.subdivisions.get("sub_1")!, geometry: seamRegion });
    fake.mapLayers.set("bg_far", {
      ...fake.mapLayers.get("bg_1")!,
      id: "bg_far",
      featureId: "far_land",
      geometry: rect(30, 0, 50, 10),
    });
    return fake;
  }

  it("a cut at 40°E leaves a nation across the seam and its regions as they were", async () => {
    const { db, mapLayers, subdivisions } = seamDb();
    const res = await editRealmCoastline(db, "r_1", "u_admin", {
      operation: "cut",
      geometry: rect(35, 2, 45, 8),
    });
    expect(res).toMatchObject({ clippedNations: 0, clippedRegions: 0 });
    expect(mapLayers.get("pol_1")?.geometry).toBe(seamNation);
    expect(mapLayers.get("bg_1")?.geometry).toBe(seamNation);
    expect(subdivisions.get("sub_1")?.geometry).toBe(seamRegion);
  });

  it("turns a nation about its own middle, without refusing a neighbour on the other side of the world", async () => {
    const { db, mapLayers } = seamDb();
    mapLayers.set("pol_far", {
      ...mapLayers.get("pol_1")!,
      id: "pol_far",
      featureId: "far",
      countryId: "c_2",
      geometry: rect(35, 2, 45, 8),
    });
    await transformSelectedNations(db, "r_1", "u_admin", {
      featureIds: ["caphiria"],
      rotateDeg: 20,
      scaleFactor: 0.9,
    });
    const turned = mapLayers.get("pol_1")?.geometry as Polygon;
    for (const [lng] of turned.coordinates[0]!) expect(Math.abs(lng!)).toBeGreaterThan(165);
    expect(mapLayers.get("bg_far")?.geometry).toEqual(rect(30, 0, 50, 10));
  });
});

describe("building tools refuse a map that changed under them", () => {
  const CHANGED = "The map changed while this was running. Try again.";
  type Fake = ReturnType<typeof makeFakeDb>;
  const seedAltitude = ({ mapLayers }: Fake) =>
    mapLayers.set("alt_1", {
      ...mapLayers.get("bg_1")!,
      id: "alt_1",
      layerType: "altitudes",
      featureId: "alt_low",
    });

  const move = (fake: Fake) =>
    transformSelectedNations(fake.db, "r_1", "u_admin", { featureIds: ["caphiria"], translateLng: 1 });
  const cut = (fake: Fake) =>
    editRealmCoastline(fake.db, "r_1", "u_admin", { operation: "cut", geometry: rect(8, 0, 22, 22) });
  const terrain = (fake: Fake) =>
    generateTerrainInArea(fake.db, "r_1", "u_admin", {
      areaGeometry: rect(1, 1, 7, 7),
      seed: 77,
      reliefStrength: 0.7,
      mountainChains: 2,
      surroundingElevationM: 150,
    });
  const continent = (fake: Fake) =>
    applyContinentPatch(fake.db, "r_1", "u_admin", {
      areaGeometry: rect(1, 1, 7, 7),
      mode: "terrain-only",
      seed: 42,
      cellCount: 2500,
    });

  it.each([
    { name: "a move, when the nation changed", run: move, table: "mapLayers", id: "pol_1" },
    { name: "a move, when a region changed", run: move, table: "subdivisions", id: "sub_1" },
    { name: "a move, when a city was moved", run: move, table: "cities", id: "city_1" },
    { name: "a coastline cut, when the nation changed", run: cut, table: "mapLayers", id: "pol_1" },
    { name: "a coastline cut, when a region changed", run: cut, table: "subdivisions", id: "sub_1" },
    { name: "terrain in an area, when its altitudes changed", run: terrain, table: "mapLayers", id: "alt_1" },
    { name: "a continent patch, when its altitudes changed", run: continent, table: "mapLayers", id: "alt_1" },
  ] as const)("$name", async ({ run, table, id }) => {
    const fake = makeFakeDb();
    seedAltitude(fake);
    fake.cities.set("city_1", { ...fake.cities.get("city_1")!, coordinates: [5, 5] });
    // Another editor saves the row after the tool read it
    fake.hooks.beforeWrite = () => {
      fake[table].set(id, {
        ...fake[table].get(id)!,
        geometry: rect(3, 3, 9, 9),
        updatedAt: new Date(1e9),
      });
    };
    await expect(run(fake)).rejects.toThrow(CHANGED);
    // The other editor's shape stands and nothing was logged
    expect(fake[table].get(id)?.geometry).toEqual(rect(3, 3, 9, 9));
    expect(fake.logs).toHaveLength(0);
  });
});

describe("a terrain edit and the jobs already queued", () => {
  const terrainRun = { steps: ["relief", "climate"], dryRun: false };
  const queued = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    realmId: "r_1",
    kind: "map-pipeline",
    status: "queued",
    dryRun: false,
    options: terrainRun,
    ...over,
  });
  const after = async (...waiting: Array<Record<string, unknown>>) => {
    const { db, jobs } = makeFakeDb();
    jobs.push(...waiting);
    const result = await queueTerrainRebuild(db, "r_1", "u_admin");
    return { result, added: jobs.slice(waiting.length) };
  };

  it.each([
    ["a dry run of every step", { dryRun: true, options: { ...terrainRun, dryRun: true } }],
    ["a run whose options alone say dry", { options: { ...terrainRun, dryRun: true } }],
    ["a run whose row alone says dry", { dryRun: true }],
    ["a labels-only run", { options: { steps: ["labels"], dryRun: false } }],
    ["a relief-only run", { options: { steps: ["relief"], dryRun: false } }],
    ["a climate-only run", { options: { steps: ["climate"], dryRun: false } }],
    [
      "options that do not parse",
      { options: { ...terrainRun, steps: ["relief", "climate", "x"] } },
    ],
    ["no options", { options: null }],
    ["a run already running", { status: "running" }],
    ["another realm's run", { realmId: "r_2" }],
    ["another kind of job", { kind: "world" }],
  ])("queues its own job beside %s", async (_case, over) => {
    const { result, added } = await after(queued("waiting", over));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ dryRun: false, options: terrainRun });
    expect(result).toEqual({ queued: true, jobId: added[0]!.id });
  });

  it.each([
    ["a queued relief and climate run", terrainRun],
    [
      "a queued run of every step",
      {
        steps: ["repair", "physical", "rasters", "relief", "climate", "labels", "flags", "areas"],
        dryRun: false,
      },
    ],
  ])("relies on %s", async (_case, options) => {
    const { result, added } = await after(queued("waiting", { options }));
    expect(added).toHaveLength(0);
    expect(result).toEqual({ queued: true, jobId: "waiting" });
  });

  it("looks past a queued job that does not cover it to one that does", async () => {
    const { result, added } = await after(
      queued("labels", { options: { steps: ["labels"], dryRun: false } }),
      queued("terrain")
    );
    expect(added).toHaveLength(0);
    expect(result).toEqual({ queued: true, jobId: "terrain" });
  });
});
