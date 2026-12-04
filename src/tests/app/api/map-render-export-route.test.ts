/**
 * @jest-environment node
 */
import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";

const mockResolveTileRealm = jest.fn();
const mockCreateWholeRealmGeoJsonStream = jest.fn();
const mockCheckRateLimit = jest.fn(() => ({ ok: true as const }));
const mockRealmFindUnique = jest.fn();

jest.mock("~/server/db", () => ({
  db: {
    realm: {
      findUnique: (...args: unknown[]) => mockRealmFindUnique(...args),
    },
  },
}));

jest.mock("~/server/modules/maps/realm-tile-access", () => ({
  PRIVATE_TILE_CACHE: "private, no-store",
  resolveTileRealm: (...args: unknown[]) => mockResolveTileRealm(...args),
}));

jest.mock("~/server/modules/maps/whole-map-export", () => {
  const actual = jest.requireActual("~/server/modules/maps/whole-map-export");
  return {
    ...actual,
    createWholeRealmGeoJsonStream: (...args: unknown[]) =>
      mockCreateWholeRealmGeoJsonStream(...args),
  };
});

jest.mock("~/server/modules/maps/map-render", () => {
  const actual = jest.requireActual("~/server/modules/maps/map-render");
  return {
    ...actual,
    checkMapRenderRateLimit: () => mockCheckRateLimit(),
  };
});

import { GET } from "~/app/api/map-render/[realm]/export.geojson/route";
import { createWholeRealmGeoJsonStream } from "~/server/modules/maps/whole-map-export-stream";

function textStream(payload: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
}

describe("GET /api/map-render/[realm]/export.geojson", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCheckRateLimit.mockReturnValue({ ok: true });
  });

  it("returns 404 with private Cache-Control when the realm is unknown or hidden", async () => {
    mockResolveTileRealm.mockResolvedValue(null);
    const req = new NextRequest(
      "http://localhost:3000/api/map-render/secret-draft/export.geojson?preview=bad"
    );
    const res = await GET(req, { params: Promise.resolve({ realm: "secret-draft" }) });

    expect(mockResolveTileRealm).toHaveBeenCalledWith("secret-draft", "bad");
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("short-circuits with 304 on matching weak If-None-Match before streaming the GeoJSON export", async () => {
    mockResolveTileRealm.mockResolvedValue({ id: "realm-1", slug: "aurelia", access: "public" });
    mockRealmFindUnique.mockResolvedValue({ mapVersion: 7 });

    const req = new NextRequest("http://localhost:3000/api/map-render/aurelia/export.geojson", {
      headers: { "if-none-match": 'W/"whole-geojson-realm-1-v7"' },
    });
    const res = await GET(req, { params: Promise.resolve({ realm: "aurelia" }) });

    expect(res.status).toBe(304);
    expect(mockCreateWholeRealmGeoJsonStream).not.toHaveBeenCalled();
  });

  it("streams private draft exports with private Cache-Control and bypasses 304", async () => {
    mockResolveTileRealm.mockResolvedValue({ id: "draft-1", slug: "draft-a", access: "private" });
    mockRealmFindUnique.mockResolvedValue({ mapVersion: 3 });
    mockCreateWholeRealmGeoJsonStream.mockResolvedValue({
      filename: "draft-a-whole-map.geojson",
      mapVersion: 3,
      stream: textStream('{"type":"FeatureCollection","features":[]}'),
    });

    const req = new NextRequest(
      "http://localhost:3000/api/map-render/draft-a/export.geojson?preview=tok123",
      { headers: { "if-none-match": '"whole-geojson-draft-1-v3"' } }
    );
    const res = await GET(req, { params: Promise.resolve({ realm: "draft-a" }) });

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(mockCreateWholeRealmGeoJsonStream).toHaveBeenCalledWith(expect.anything(), "draft-1");
    expect(await res.json()).toEqual({ type: "FeatureCollection", features: [] });
  });

  it("returns 429 with Retry-After when rate limited", async () => {
    mockCheckRateLimit.mockReturnValue({ ok: false, retryAfterSec: 42 } as never);
    const req = new NextRequest("http://localhost:3000/api/map-render/aurelia/export.geojson");
    const res = await GET(req, { params: Promise.resolve({ realm: "aurelia" }) });

    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("streams valid GeoJSON in keyset-paginated DB chunks without buffering the collection in an in-memory cache", async () => {
    const emptyFind = jest.fn(async () => []);
    const zeroCount = jest.fn(async () => 0);
    const fakeDb = {
      realm: {
        findUnique: jest.fn(async () => ({
          slug: "aurelia",
          name: "Aurelia",
          mapVersion: 5,
          status: "active",
        })),
      },
      mapDraft: { findUnique: jest.fn(async () => null) },
      mapLayer: {
        groupBy: jest.fn(async () => [{ layerType: "political", _count: { _all: 1 } }]),
        findMany: jest.fn(async () => [
          {
            id: "ml_1",
            layerType: "political",
            featureId: "solaria",
            displayName: "Solaria",
            countryId: "c_1",
            areaSqKm: 1200,
            properties: { fill: "#3b82f6" },
            geometry: {
              type: "Polygon",
              coordinates: [
                [
                  [0, 0],
                  [1, 0],
                  [1, 1],
                  [0, 1],
                  [0, 0],
                ],
              ],
            },
            country: { name: "Solaria", slug: "solaria", flag: null, wikiPageTitle: null },
          },
        ]),
      },
      subdivision: { findMany: emptyFind, count: zeroCount },
      city: { findMany: emptyFind, count: zeroCount },
      pointOfInterest: { findMany: emptyFind, count: zeroCount },
      namedRiver: { findMany: emptyFind, count: zeroCount },
      namedLake: { findMany: emptyFind, count: zeroCount },
      mapLabel: { findMany: emptyFind, count: zeroCount },
      transportRoute: { findMany: emptyFind, count: zeroCount },
    } as unknown as PrismaClient;

    const streamed = await createWholeRealmGeoJsonStream(fakeDb, "realm-1");
    expect(streamed.filename).toBe("aurelia-whole-map.geojson");
    // backpressure: no rows are read until the client reads past the header
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fakeDb.mapLayer.findMany).not.toHaveBeenCalled();
    const body = await new Response(streamed.stream).text();
    const parsed = JSON.parse(body) as {
      type: string;
      metadata: { realm: string; mapVersion: number };
      features: Array<{ id: string }>;
    };
    expect(parsed.type).toBe("FeatureCollection");
    expect(parsed.metadata.realm).toBe("aurelia");
    expect(parsed.metadata.mapVersion).toBe(5);
    expect(parsed.features.map((f) => f.id)).toEqual(["nation:solaria"]);
  });
});
