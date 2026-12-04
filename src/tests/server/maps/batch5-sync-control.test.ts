/**
 * @jest-environment node
 */
import type { PrismaClient } from "@prisma/client";
import {
  expandOfficerMapPowers,
  MAP_CLASSIC_POWERS,
  MAP_FOUNDER_ONLY_POWERS,
  MAP_SCOPED_FLAG,
} from "~/lib/realms/realm-region";
import {
  canGenerateRealmWorld,
  canImportRealmMap,
  hasMapPower,
  mapOfficerPowers,
  type RealmActor,
} from "~/server/modules/realms/realms.access";
import { realmMapAccess } from "~/server/modules/realms/realms.map-access";
import { realmFactsSource } from "~/lib/maps/realm-map-settings";
import { factMismatchAttention } from "~/lib/maps/editor/attention";
import { renameCountryInTx } from "~/server/shared/country-rename";
import {
  syncCountryMapColorFromCountry,
  syncNationIdentityFromMap,
} from "~/server/modules/maps/nation-sync";
import {
  computeCountryMeasuredFacts,
  detectRealmFactMismatches,
  syncMeasuredFactsToCountry,
} from "~/server/modules/maps/measured-facts";
import { autoMatchRealmWikiLinks } from "~/server/modules/maps/wiki-link-sync";
import { createWholeRealmGeoJsonStream } from "~/server/modules/maps/whole-map-export";

jest.mock("~/server/shared/map-invalidation", () => ({
  invalidateRealmMap: jest.fn(async () => 2),
}));

jest.mock("~/server/modules/maps/map-change-log", () => ({
  withMapChange: jest.fn(async (_db, _meta, _refs, fn: () => Promise<{ result: unknown }>) => {
    const out = await fn();
    return { result: out.result, changeId: "chg-1" };
  }),
}));

const actor = (clerkUserId: string, roleName?: string): RealmActor => ({
  id: `u-${clerkUserId}`,
  clerkUserId,
  role: roleName ? { name: roleName, level: roleName === "admin" ? 10 : 50 } : null,
});

describe("Batch 5 granular per-officer map permissions", () => {
  const realm = { id: "realm-1", ownerId: "founder-1" };

  it("lets legacy Map officers keep the 4 classic powers while new powers stay founder-only", () => {
    const officers = [{ userId: "legacy-off", powers: ["map"] }];
    const expanded = expandOfficerMapPowers(["map"]);
    expect(expanded).toEqual([...MAP_CLASSIC_POWERS]);
    for (const p of MAP_FOUNDER_ONLY_POWERS) {
      expect(expanded).not.toContain(p);
    }

    const legacy = actor("legacy-off");
    expect(canImportRealmMap(legacy, realm, officers)).toBe(true);
    expect(canGenerateRealmWorld(legacy, realm, officers)).toBe(true);
    expect(hasMapPower(legacy, realm, officers, "map_revert")).toBe(true);
    expect(hasMapPower(legacy, realm, officers, "map_approve")).toBe(true);
    expect(hasMapPower(legacy, realm, officers, "map_coastline")).toBe(false);
    expect(hasMapPower(legacy, realm, officers, "map_delete_shape")).toBe(false);
    expect(hasMapPower(legacy, realm, officers, "map_restore_checkpoint")).toBe(false);
  });

  it("lets founders grant classic and founder-only map powers independently", () => {
    const officers = [
      { userId: "approver", powers: ["map", MAP_SCOPED_FLAG, "map_approve"] },
      { userId: "coaster", powers: ["map", MAP_SCOPED_FLAG, "map_coastline", "map_restore_checkpoint"] },
    ];
    const approver = actor("approver");
    expect(hasMapPower(approver, realm, officers, "map_approve")).toBe(true);
    expect(canImportRealmMap(approver, realm, officers)).toBe(false);
    expect(hasMapPower(approver, realm, officers, "map_revert")).toBe(false);
    expect(canGenerateRealmWorld(approver, realm, officers)).toBe(false);

    const coaster = actor("coaster");
    expect(hasMapPower(coaster, realm, officers, "map_coastline")).toBe(true);
    expect(hasMapPower(coaster, realm, officers, "map_restore_checkpoint")).toBe(true);
    expect(hasMapPower(coaster, realm, officers, "map_delete_shape")).toBe(false);
  });

  it("grants founders and site admins all 7 map powers and blocks archived realms", async () => {
    expect(mapOfficerPowers(actor("founder-1"), realm, [])).toHaveLength(7);
    expect(mapOfficerPowers(actor("staff-1", "admin"), realm, [])).toHaveLength(7);

    const db = {
      realm: {
        findUnique: jest.fn(async () => ({
          id: "realm-1",
          ownerId: "founder-1",
          status: "archived",
          officers: [{ userId: "legacy-off", powers: ["map"] }],
        })),
      },
    } as unknown as PrismaClient;
    const access = await realmMapAccess(db, actor("founder-1"), "realm-1");
    expect(access.canEdit).toBe(false);
    expect(access.mapPowers.map_coastline).toBe(false);
  });
});

describe("Batch 5 two-way nation identity sync", () => {
  it("syncs name, flag, and map colour from the map editor to Country, NationalIdentity, and sibling MapLayers", async () => {
    const mapLayerUpdates: Array<{ where: unknown; data: unknown }> = [];
    const countryUpdates: Array<{ where: unknown; data: unknown }> = [];
    const identityUpserts: Array<{ where: unknown; update: unknown }> = [];

    const tx = {
      country: {
        findFirst: jest.fn(async () => null),
        update: jest.fn(async (args) => {
          countryUpdates.push(args);
          return { id: "c1", name: args.data.name, slug: args.data.slug, flag: args.data.flag };
        }),
      },
      nationalIdentity: {
        upsert: jest.fn(async (args) => {
          identityUpserts.push(args);
          return args.update;
        }),
      },
      countrySlugRedirect: {
        deleteMany: jest.fn(async () => ({ count: 0 })),
        upsert: jest.fn(async () => ({})),
      },
      mapLayer: {
        updateMany: jest.fn(async () => ({ count: 1 })),
        update: jest.fn(async (args) => {
          mapLayerUpdates.push(args);
          return args.data;
        }),
        findMany: jest.fn(async () => [{ id: "ml-sibling", properties: { fill: "#111111" } }]),
      },
    };

    const db = {
      country: { findFirst: jest.fn(async () => null) },
      realmPage: { findFirst: jest.fn(async () => null) },
      mapLayer: {
        findFirst: jest.fn(async () => ({
          id: "ml-1",
          featureId: "nat-1",
          displayName: "Oldia",
          countryId: "c1",
          properties: { fill: "#111111" },
          country: {
            id: "c1",
            realmId: "realm-1",
            name: "Oldia",
            slug: "oldia",
            flag: null,
            ownerUserId: "u-owner",
          },
        })),
        findMany: jest.fn(async () => [{ id: "ml-sibling", properties: { fill: "#111111" } }]),
      },
      $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaClient;

    const synced = await syncNationIdentityFromMap(
      db,
      "realm-1",
      "clerk-1",
      {
        featureId: "nat-1",
        name: "Newia",
        flag: "https://ixwiki.com/flag.png",
        fillColor: "#2563eb",
      },
      { isFounder: true }
    );

    expect(synced).toEqual({
      featureId: "nat-1",
      countryId: "c1",
      name: "Newia",
      slug: "newia",
      flag: "https://ixwiki.com/flag.png",
      fillColor: "#2563eb",
    });
    expect(countryUpdates[0]?.data).toMatchObject({
      name: "Newia",
      slug: "newia",
      flag: "https://ixwiki.com/flag.png",
    });
    expect(identityUpserts[0]?.update).toEqual({ countryName: "Newia" });
    expect(tx.mapLayer.updateMany).toHaveBeenCalledWith({
      where: { countryId: "c1", layerType: "political", isActive: true },
      data: { displayName: "Newia" },
    });
    // Primary + sibling shape both renamed and recoloured
    expect(mapLayerUpdates).toHaveLength(2);
    expect(mapLayerUpdates[1]?.data).toEqual({
      displayName: "Newia",
      properties: { fill: "#2563eb", _fillColor: "#2563eb" },
    });
  });

  it("syncs rename and map colour from Country back to linked political MapLayers", async () => {
    const mapLayerUpdateMany = jest.fn(async () => ({ count: 1 }));
    const tx = {
      country: {
        findFirst: jest.fn(async () => null),
        update: jest.fn(async () => ({ id: "c1", name: "Solaria", slug: "solaria" })),
      },
      nationalIdentity: { upsert: jest.fn(async () => ({})) },
      countrySlugRedirect: {
        deleteMany: jest.fn(async () => ({ count: 0 })),
        upsert: jest.fn(async () => ({})),
      },
      mapLayer: { updateMany: mapLayerUpdateMany },
    };
    await renameCountryInTx(tx as never, { id: "c1", slug: "old" }, "Solaria");
    expect(mapLayerUpdateMany).toHaveBeenCalledWith({
      where: { countryId: "c1", layerType: "political", isActive: true },
      data: { displayName: "Solaria" },
    });

    const layerUpdate = jest.fn(async () => ({}));
    const colorDb = {
      country: { findUnique: jest.fn(async () => ({ realmId: "realm-1" })) },
      mapLayer: {
        findMany: jest.fn(async () => [{ id: "ml-1", properties: {} }]),
        update: layerUpdate,
      },
    } as unknown as PrismaClient;
    const res = await syncCountryMapColorFromCountry(colorDb, "c1", "#10b981");
    expect(res).toEqual({ updated: 1, fillColor: "#10b981" });
    expect(layerUpdate).toHaveBeenCalledWith({
      where: { id: "ml-1" },
      data: { properties: { fill: "#10b981", _fillColor: "#10b981" } },
    });
  });
});

describe("Batch 5 measured facts, factsSource setting, and Needs attention mismatches", () => {
  it("defaults existing realms without factsSource to 'player' and respects explicit 'map'", () => {
    expect(realmFactsSource(null)).toBe("player");
    expect(realmFactsSource({ map: {} })).toBe("player");
    expect(realmFactsSource({ map: { factsSource: "map" } })).toBe("map");
  });

  it("computes measured facts, flags stated-vs-measured mismatches, and syncs in 'map' mode", async () => {
    let mode: "player" | "map" = "player";
    const countryUpdate = jest.fn(async () => ({}));
    const identityUpsert = jest.fn(async () => ({}));

    const db = {
      realm: { findUnique: jest.fn(async () => ({ settings: { map: { factsSource: mode } } })) },
      country: {
        findUnique: jest.fn(async () => ({
          id: "c1",
          name: "Solaria",
          realmId: "realm-1",
          landArea: 10000,
          areaSqMi: null,
          coastlineKm: 240,
          nationalIdentity: { capitalCity: "Old Capital", largestCity: "Port Dawn" },
        })),
        findMany: jest.fn(async () => [
          {
            id: "c1",
            name: "Solaria",
            landArea: 10000,
            areaSqMi: null,
            nationalIdentity: { capitalCity: "Old Capital", largestCity: "Port Dawn" },
          },
        ]),
        update: countryUpdate,
      },
      nationalIdentity: { upsert: identityUpsert },
      mapLayer: {
        findMany: jest.fn(async () => [{ countryId: "c1", areaSqKm: 25000, geometry: null }]),
      },
      subdivision: {
        findMany: jest.fn(async () => [{ name: "North Reach" }, { name: "South Vale" }]),
      },
      city: {
        findMany: jest.fn(async () => [
          { id: "city-1", countryId: "c1", name: "Solis", population: 900000, isNationalCapital: true },
          { id: "city-2", countryId: "c1", name: "Port Dawn", population: 400000, isNationalCapital: false },
        ]),
      },
      countryGeoProfile: { findUnique: jest.fn(async () => ({ coastlineKm: 520 })) },
    } as unknown as PrismaClient;

    const facts = await computeCountryMeasuredFacts(db, "c1");
    expect(facts?.measuredAreaSqKm).toBe(25000);
    expect(facts?.coastlineKm).toBe(520);
    expect(facts?.regionCount).toBe(2);
    expect(facts?.capital?.name).toBe("Solis");
    expect(facts?.mismatches.map((m) => m.field)).toEqual(["area", "capital", "largestCity"]);

    const report = await detectRealmFactMismatches(db, "realm-1");
    expect(report.factsSource).toBe("player");
    expect(report.mismatches).toHaveLength(3);
    const items = factMismatchAttention(report.mismatches);
    expect(items[0]?.kind).toBe("fact-mismatch");
    expect(items[0]?.label).toContain("Solaria");

    // In player mode, non-forced sync leaves stated values untouched
    const skipped = await syncMeasuredFactsToCountry(db, "c1");
    expect(skipped.applied).toBe(false);
    expect(countryUpdate).not.toHaveBeenCalled();

    // In map mode, measured facts flow directly onto Country & NationalIdentity
    mode = "map";
    const applied = await syncMeasuredFactsToCountry(db, "c1");
    expect(applied.applied).toBe(true);
    expect(countryUpdate).toHaveBeenCalledWith({
      where: { id: "c1" },
      data: { landArea: 25000, areaSqMi: Math.round(25000 * 0.386102), coastlineKm: 520 },
    });
    expect(identityUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { countryId: "c1" },
        update: {
          capitalCity: "Solis",
          capitalCityId: "city-1",
          largestCity: "Solis",
          largestCityId: "city-1",
        },
      })
    );
  });
});

describe("Batch 5 automatic Feature ↔ Wiki link sync & whole-map GeoJSON export", () => {
  it("auto-matches unlinked features (preferring disambiguated titles), normalizes casing, and flags broken links", async () => {
    const cityUpdate = jest.fn(async () => ({}));
    const countryUpdate = jest.fn(async () => ({}));
    const riverUpdate = jest.fn(async () => ({}));

    const db = {
      wikiArticle: {
        findMany: jest.fn(async () => [
          { title: "Solaria", slug: "solaria" },
          { title: "Solis (Solaria)", slug: "solis-solaria" },
          { title: "Great River", slug: "great-river" },
        ]),
      },
      country: {
        findMany: jest.fn(async () => [{ id: "c1", name: "Solaria", wikiPageTitle: "solaria" }]),
        update: countryUpdate,
      },
      city: {
        findMany: jest.fn(async () => [
          { id: "city-1", name: "Solis", wikiPageTitle: null, country: { name: "Solaria" } },
          { id: "city-2", name: "Ghost Town", wikiPageTitle: "Missing_Article", country: { name: "Solaria" } },
        ]),
        update: cityUpdate,
      },
      pointOfInterest: { findMany: jest.fn(async () => []), update: jest.fn() },
      namedRiver: {
        findMany: jest.fn(async () => [
          { id: "riv-1", name: "Great River", wikiPageTitle: null, country: { name: "Solaria" } },
        ]),
        update: riverUpdate,
      },
      namedLake: { findMany: jest.fn(async () => []), update: jest.fn() },
    } as unknown as PrismaClient;

    const result = await autoMatchRealmWikiLinks(db, "realm-1");
    expect(result.scanned).toBe(4);
    expect(result.matched).toBe(3);
    expect(result.updated).toBe(3);
    expect(result.broken).toBe(1);
    expect(result.brokenLinks[0]?.wikiPageTitle).toBe("Missing_Article");
    expect(countryUpdate).toHaveBeenCalledWith({
      where: { id: "c1" },
      data: { wikiPageTitle: "Solaria" },
    });
    expect(cityUpdate).toHaveBeenCalledWith({
      where: { id: "city-1" },
      data: { wikiPageTitle: "Solis (Solaria)" },
    });
    expect(riverUpdate).toHaveBeenCalledWith({
      where: { id: "riv-1" },
      data: { wikiPageTitle: "Great River" },
    });
  });

  it("does not double-scale stored MapLayer.areaSqKm on custom planet radii", async () => {
    const db = {
      country: {
        findUnique: jest.fn(async () => ({
          id: "c1",
          name: "Aurelia",
          realmId: "r_big",
          landArea: 50000,
          capital: null,
        })),
      },
      realm: {
        findUnique: jest.fn(async () => ({
          settings: { map: { radiusKm: 12742, factsSource: "player" } },
        })),
      },
      mapLayer: {
        findMany: jest.fn(async () => [{ id: "ml1", areaSqKm: 50000, geometry: null }]),
      },
      subdivision: { findMany: jest.fn(async () => []) },
      city: { findMany: jest.fn(async () => []) },
      countryGeoProfile: { findUnique: jest.fn(async () => null) },
    } as unknown as PrismaClient;
    const facts = await computeCountryMeasuredFacts(db, "c1");
    expect(facts?.measuredAreaSqKm).toBe(50000);
  });

  it("exports nations, landmass, regions, cities, places, water, and labels as one GeoJSON FeatureCollection", async () => {
    const poly = {
      type: "Polygon",
      coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
    };
    const db = {
      realm: { findUnique: jest.fn(async () => ({ slug: "aurelia", name: "Aurelia", mapVersion: 9 })) },
      mapLayer: {
        groupBy: jest.fn(async () => [
          { layerType: "political", _count: { _all: 1 } },
          { layerType: "background", _count: { _all: 1 } },
        ]),
        findMany: jest.fn(async ({ where }: { where?: { layerType?: { in?: string[] } } } = {}) => {
          const all = [
            {
              id: "ml-1",
              layerType: "political",
              featureId: "nat-1",
              displayName: "Solaria",
              countryId: "c1",
              areaSqKm: 12000,
              properties: { fill: "#2563eb" },
              geometry: poly,
              country: { name: "Solaria", slug: "solaria", flag: null, wikiPageTitle: "Solaria" },
            },
            {
              id: "ml-bg",
              layerType: "background",
              featureId: "bg-1",
              displayName: "Mainland",
              countryId: null,
              areaSqKm: null,
              properties: {},
              geometry: poly,
              country: null,
            },
          ];
          const allowed = where?.layerType?.in;
          return allowed ? all.filter((r) => allowed.includes(r.layerType)) : all;
        }),
      },
      subdivision: {
        count: jest.fn(async () => 1),
        findMany: jest.fn(async () => [
          { id: "sub-1", countryId: "c1", name: "North Reach", type: "province", level: 1, color: "#60a5fa", areaSqKm: 4000, population: 100000, geometry: poly },
        ]),
      },
      city: {
        count: jest.fn(async () => 1),
        findMany: jest.fn(async () => [
          { id: "city-1", countryId: "c1", subdivisionId: "sub-1", name: "Solis", type: "city", population: 500000, isNationalCapital: true, isSubdivisionCapital: true, wikiPageTitle: "Solis", coordinates: [5, 5] },
        ]),
      },
      pointOfInterest: {
        count: jest.fn(async () => 1),
        findMany: jest.fn(async () => [
          { id: "poi-1", countryId: "c1", subdivisionId: "sub-1", name: "Sun Citadel", category: "landmark", description: null, wikiPageTitle: null, coordinates: [6, 6] },
        ]),
      },
      namedRiver: {
        count: jest.fn(async () => 1),
        findMany: jest.fn(async () => [
          { id: "riv-1", countryId: null, name: "Great River", lengthKm: 420, wikiPageTitle: "Great River", geometry: { type: "LineString", coordinates: [[1, 1], [8, 8]] } },
        ]),
      },
      namedLake: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      transportRoute: { count: jest.fn(async () => 0), findMany: jest.fn(async () => []) },
      mapLabel: {
        count: jest.fn(async () => 1),
        findMany: jest.fn(async () => [
          { id: "lbl-1", countryId: null, text: "Aurelian Sea", labelType: "sea", fontSize: 16, color: "#1e293b", rotation: 0, coordinates: [-5, 5] },
        ]),
      },
    } as unknown as PrismaClient;

    const exported = await createWholeRealmGeoJsonStream(db, "realm-1");
    expect(exported.filename).toBe("aurelia-whole-map.geojson");
    const reader = exported.stream.getReader();
    const decoder = new TextDecoder();
    let jsonText = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      jsonText += decoder.decode(value, { stream: true });
    }
    jsonText += decoder.decode();
    const geojson = JSON.parse(jsonText) as {
      type: string;
      metadata: { counts: Record<string, number> };
      features: Array<{ properties?: { collection?: string } }>;
    };
    expect(geojson.metadata.counts).toEqual({
      nations: 1,
      landmass: 1,
      regions: 1,
      cities: 1,
      places: 1,
      water: 1,
      labels: 1,
      total: 7,
    });
    expect(geojson.type).toBe("FeatureCollection");
    expect(geojson.features).toHaveLength(7);
    expect(geojson.features.map((f) => f.properties?.collection)).toEqual([
      "nation",
      "landmass",
      "region",
      "city",
      "place",
      "water",
      "label",
    ]);
  });
});
