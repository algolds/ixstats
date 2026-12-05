/**
 * @jest-environment node
 */
import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { SYSTEM_REALM_IDS } from "~/lib/realms/realm-ids";
import { assertCountryRealmReadable } from "~/server/api/trpc/realm-scope";
import { cacheRealmKey } from "~/lib/cache/trpc-cache";
import { acquireExportSlot, withRenderSlot } from "~/server/modules/maps/render-limits";
import { parseCentroidCoords } from "~/server/modules/maps/layer-geometry";
import { serveRealmRaster } from "~/server/modules/maps/realm-rasters.serve";
import { resolveTileRealm } from "~/server/modules/maps/realm-tile-access";
import {
  rasterVersionDir,
  rasterVersionExists,
  readRasterFile,
} from "~/server/modules/maps/realm-rasters.storage";

jest.mock("~/server/modules/maps/realm-tile-access", () => {
  const actual = jest.requireActual<typeof import("~/server/modules/maps/realm-tile-access")>(
    "~/server/modules/maps/realm-tile-access"
  );
  return {
    ...actual,
    resolveTileRealm: jest.fn(),
  };
});

jest.mock("~/server/modules/maps/realm-rasters.storage", () => {
  const actual = jest.requireActual<typeof import("~/server/modules/maps/realm-rasters.storage")>(
    "~/server/modules/maps/realm-rasters.storage"
  );
  return {
    ...actual,
    rasterVersionDir: jest.fn(),
    rasterVersionExists: jest.fn(),
    readRasterFile: jest.fn(),
  };
});

const mockedResolveTileRealm = resolveTileRealm as jest.MockedFunction<typeof resolveTileRealm>;
const mockedRasterVersionDir = rasterVersionDir as jest.MockedFunction<typeof rasterVersionDir>;
const mockedRasterVersionExists = rasterVersionExists as jest.MockedFunction<
  typeof rasterVersionExists
>;
const mockedReadRasterFile = readRasterFile as jest.MockedFunction<typeof readRasterFile>;

describe("Batch 1: realm-scoped country read access", () => {
  it("rejects countries belonging to unpublished draft realms for anonymous viewers", async () => {
    const db = {
      country: {
        findUnique: jest.fn(async () => ({
          realmId: "realm_secret",
          realm: { id: "realm_secret", status: "draft", ownerId: "owner_1" },
        })),
      },
      realm: { findUnique: jest.fn(async () => null) },
    } as unknown as Pick<PrismaClient, "country" | "realm">;

    await expect(
      assertCountryRealmReadable({ db, user: null }, "country_1")
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects countries belonging to system realms", async () => {
    const sysId = SYSTEM_REALM_IDS[0]!;
    const db = {
      country: {
        findUnique: jest.fn(async () => ({
          realmId: sysId,
          realm: { id: sysId, status: "active", ownerId: null },
        })),
      },
      realm: { findUnique: jest.fn(async () => null) },
    } as unknown as Pick<PrismaClient, "country" | "realm">;

    await expect(
      assertCountryRealmReadable({ db, user: null }, "country_sys")
    ).rejects.toBeInstanceOf(TRPCError);
  });

  it("allows countries belonging to active realms", async () => {
    const db = {
      country: {
        findUnique: jest.fn(async () => ({
          realmId: "realm_pub",
          realm: { id: "realm_pub", status: "active", ownerId: "owner_1" },
        })),
      },
      realm: { findUnique: jest.fn(async () => null) },
    } as unknown as Pick<PrismaClient, "country" | "realm">;

    await expect(assertCountryRealmReadable({ db, user: null }, "country_pub")).resolves.toBe(
      "realm_pub"
    );
  });
});

describe("Batch 1: entity-scoped tRPC cache key isolation", () => {
  it("isolates signed-in reads by viewer id when entityScoped is true", () => {
    const anonKey = cacheRealmKey({
      entityScoped: true,
      userId: undefined,
      activeRealmId: undefined,
    });
    const adminKey = cacheRealmKey({
      entityScoped: true,
      userId: "user_admin_1",
      activeRealmId: "realm_1",
    });
    const otherUserKey = cacheRealmKey({
      entityScoped: true,
      userId: "user_member_2",
      activeRealmId: "realm_1",
    });

    expect(anonKey).not.toBe(adminKey);
    expect(adminKey).not.toBe(otherUserKey);
    expect(adminKey).toContain("v:user_admin_1");
  });
});

describe("Batch 1: serveRealmRaster slug resolution and Cache-Control headers", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("resolves realm slug to canonical id before looking up disk directory and serves shorter slug Cache-Control", async () => {
    mockedResolveTileRealm.mockResolvedValueOnce({ id: "realm_canon_id", access: "public" });
    mockedRasterVersionDir.mockReturnValueOnce("/tmp/rasters/realm_canon_id/relief/v1");
    mockedReadRasterFile.mockResolvedValueOnce(new Uint8Array([1, 2, 3, 4]));

    const res = await serveRealmRaster(
      { realm: "my-realm-slug", layer: "relief", version: "v1" },
      (dir) => `${dir}/0/0/0.webp`
    );

    expect(res.status).toBe(200);
    expect(mockedRasterVersionDir).toHaveBeenCalledWith("realm_canon_id", "relief", "v1");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=300");
  });

  it("serves immutable Cache-Control when addressed by canonical realm id", async () => {
    mockedResolveTileRealm.mockResolvedValueOnce({ id: "realm_canon_id", access: "public" });
    mockedRasterVersionDir.mockReturnValueOnce("/tmp/rasters/realm_canon_id/relief/v1");
    mockedReadRasterFile.mockResolvedValueOnce(new Uint8Array([9, 8, 7]));

    const res = await serveRealmRaster(
      { realm: "realm_canon_id", layer: "relief", version: "v1" },
      (dir) => `${dir}/0/0/0.webp`
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
  });

  it("returns private, no-store on 404 misses", async () => {
    mockedResolveTileRealm.mockResolvedValueOnce({ id: "realm_canon_id", access: "public" });
    mockedRasterVersionDir.mockReturnValueOnce("/tmp/rasters/realm_canon_id/relief/v1");
    mockedReadRasterFile.mockResolvedValueOnce(null);
    mockedRasterVersionExists.mockResolvedValueOnce(false);

    const res = await serveRealmRaster(
      { realm: "realm_canon_id", layer: "relief", version: "v1" },
      (dir) => `${dir}/0/0/0.webp`
    );

    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });
});

describe("Batch 1: export concurrency limiter isolation", () => {
  it("keeps export slots independent from render slots", async () => {
    const slots = [
      await acquireExportSlot(),
      await acquireExportSlot(),
      await acquireExportSlot(),
    ];
    try {
      const renderRan = await withRenderSlot(async () => "ok");
      expect(renderRan).toBe("ok");
    } finally {
      for (const release of slots) release();
    }
  });
});

describe("Batch 1: centroid coordinate parsing", () => {
  it("parses both raw [lng, lat] arrays and GeoJSON Point objects, rejecting malformed inputs", () => {
    expect(parseCentroidCoords([12.5, -45.25])).toEqual([12.5, -45.25]);
    expect(parseCentroidCoords({ type: "Point", coordinates: [12.5, -45.25] })).toEqual([
      12.5, -45.25,
    ]);
    expect(parseCentroidCoords([])).toBeNull();
    expect(parseCentroidCoords({ type: "Point", coordinates: [] })).toBeNull();
    expect(parseCentroidCoords({ type: "Point", coordinates: ["bad", 10] })).toBeNull();
    expect(parseCentroidCoords(null)).toBeNull();
  });
});
