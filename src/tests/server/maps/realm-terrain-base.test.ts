/** @jest-environment node */
const planRealmRasterMock = jest.fn();
const buildRealmRasterMock = jest.fn();
const pruneRasterVersionsMock = jest.fn();
jest.mock("~/server/modules/maps/realm-rasters.build", () => ({
  planRealmRaster: (...a: unknown[]) => planRealmRasterMock(...a),
  buildRealmRaster: (...a: unknown[]) => buildRealmRasterMock(...a),
  pruneRasterVersions: (...a: unknown[]) => pruneRasterVersionsMock(...a),
}));

const updateRealmSettingsMock = jest.fn();
jest.mock("~/server/modules/realms/realm-settings", () => ({
  updateRealmSettings: (...a: unknown[]) => updateRealmSettingsMock(...a),
}));

const invalidateRealmMapMock = jest.fn();
jest.mock("~/server/shared/map-invalidation", () => ({
  invalidateRealmMap: (...a: unknown[]) => invalidateRealmMapMock(...a),
}));

import {
  applyRealmTerrainBase,
  planRealmTerrainBase,
} from "~/server/modules/maps/realm-terrain-base";
import { climateCodeOf } from "~/lib/maps/climate-zones";
import { TERRAIN_LAYER_ID } from "~/lib/maps/raster-tiles";

describe("the Terrain base map's climate classification", () => {
  it("reads a realm's own climate key (Köppen ids become the nearest Trewartha type)", () => {
    const key = {
      system: "Köppen",
      zones: [
        { code: "Cfb", name: "Oceanic", color: "#55aa55" },
        { code: "BWh", name: "Hot desert", color: "#ff0000" },
      ],
    };
    expect(climateCodeOf(key, { climateId: "Cfb" })).toBe("Do");
    expect(climateCodeOf(key, { fill: "#FF0000" })).toBe("Bw");
    expect(climateCodeOf(key, { climateId: "Zz" })).toBeNull();
  });

  it("falls back to the feature's own Trewartha id, then its canonical fill colour", () => {
    expect(climateCodeOf(undefined, { climateId: "Aw" })).toBe("Aw");
    expect(climateCodeOf(undefined, { fill: "#ffff33" })).toBe("Bw");
    expect(climateCodeOf(undefined, { fill: "#0066cc" })).toBe("E");
    expect(climateCodeOf(undefined, {})).toBeNull();
  });
});

describe("planRealmTerrainBase and applyRealmTerrainBase", () => {
  const smallGrid = {
    width: 256,
    height: 128,
    metres: new Float32Array(256 * 128).fill(150),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    buildRealmRasterMock.mockResolvedValue({ tiles: 42 });
    pruneRasterVersionsMock.mockResolvedValue(undefined);
    updateRealmSettingsMock.mockResolvedValue(undefined);
    invalidateRealmMapMock.mockResolvedValue(undefined);
  });

  it("marks the plan unchanged when the version is already built and recorded", async () => {
    planRealmRasterMock.mockResolvedValue({
      version: "0123456789abcdef",
      maxZoom: 5,
      dir: "/tmp/terrain",
      built: true,
    });
    const db = {
      realm: {
        findUnique: jest.fn(async () => ({
          settings: {
            map: {
              rasterLayers: [
                {
                  id: TERRAIN_LAYER_ID,
                  label: "Terrain",
                  kind: "base",
                  version: "0123456789abcdef",
                  maxZoom: 5,
                },
              ],
            },
          },
        })),
      },
      mapLayer: { findMany: jest.fn(async () => []) },
      $queryRaw: jest.fn(),
    };

    const plan = await planRealmTerrainBase(db as never, "r1", smallGrid);
    expect(plan.changed).toBe(false);
    expect(plan.built).toBe(true);

    const applied = await applyRealmTerrainBase(db as never, "r1", plan);
    expect(applied).toEqual({ tiles: 0 });
    expect(buildRealmRasterMock).not.toHaveBeenCalled();
    expect(invalidateRealmMapMock).not.toHaveBeenCalled();
  });

  it("builds tiles, updates settings, prunes old versions, and invalidates when changed", async () => {
    planRealmRasterMock.mockResolvedValue({
      version: "fedcba9876543210",
      maxZoom: 5,
      dir: "/tmp/terrain",
      built: false,
    });
    const db = {
      realm: {
        findUnique: jest.fn(async () => ({
          settings: {
            map: {
              rasterLayers: [
                {
                  id: TERRAIN_LAYER_ID,
                  label: "Terrain",
                  kind: "base",
                  version: "0123456789abcdef",
                  maxZoom: 5,
                },
              ],
            },
          },
        })),
      },
      mapLayer: { findMany: jest.fn(async () => []) },
      $queryRaw: jest.fn(),
    };

    const plan = await planRealmTerrainBase(db as never, "r1", smallGrid);
    expect(plan.changed).toBe(true);
    expect(plan.previous).toBe("0123456789abcdef");

    const applied = await applyRealmTerrainBase(db as never, "r1", plan);
    expect(applied).toEqual({ tiles: 42 });
    expect(buildRealmRasterMock).toHaveBeenCalledTimes(1);
    expect(updateRealmSettingsMock).toHaveBeenCalledTimes(1);
    expect(pruneRasterVersionsMock).toHaveBeenCalledWith("r1", TERRAIN_LAYER_ID, [
      "fedcba9876543210",
      "0123456789abcdef",
    ]);
    expect(invalidateRealmMapMock).toHaveBeenCalledWith(db, "r1", { physical: false });
  });
});
