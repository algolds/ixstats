/**
 * @jest-environment node
 */
import { NextRequest } from "next/server";

const mockResolveTileRealm = jest.fn();
const mockExportWholeRealmGeoJson = jest.fn();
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

jest.mock("~/server/modules/maps/whole-map-export", () => ({
  exportWholeRealmGeoJson: (...args: unknown[]) => mockExportWholeRealmGeoJson(...args),
}));

jest.mock("~/server/modules/maps/map-render", () => {
  const actual = jest.requireActual("~/server/modules/maps/map-render");
  return {
    ...actual,
    checkMapRenderRateLimit: (...args: unknown[]) => mockCheckRateLimit(...args),
  };
});

import { GET } from "~/app/api/map-render/[realm]/export.geojson/route";

describe("GET /api/map-render/[realm]/export.geojson", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCheckRateLimit.mockReturnValue({ ok: true });
  });

  it("returns 404 with private Cache-Control when the realm is unknown or hidden", async () => {
    mockResolveTileRealm.mockResolvedValue(null);
    const req = new NextRequest("http://localhost:3000/api/map-render/secret-draft/export.geojson?preview=bad");
    const res = await GET(req, { params: Promise.resolve({ realm: "secret-draft" }) });

    expect(mockResolveTileRealm).toHaveBeenCalledWith("secret-draft", "bad");
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("short-circuits with 304 on matching weak If-None-Match before building the GeoJSON export", async () => {
    mockResolveTileRealm.mockResolvedValue({ id: "realm-1", slug: "aurelia", access: "public" });
    mockRealmFindUnique.mockResolvedValue({ mapVersion: 7 });

    const req = new NextRequest("http://localhost:3000/api/map-render/aurelia/export.geojson", {
      headers: { "if-none-match": 'W/"whole-geojson-realm-1-v7"' },
    });
    const res = await GET(req, { params: Promise.resolve({ realm: "aurelia" }) });

    expect(res.status).toBe(304);
    expect(mockExportWholeRealmGeoJson).not.toHaveBeenCalled();
  });

  it("marks private draft exports with private Cache-Control and bypasses 304", async () => {
    mockResolveTileRealm.mockResolvedValue({ id: "draft-1", slug: "draft-a", access: "private" });
    mockRealmFindUnique.mockResolvedValue({ mapVersion: 3 });
    mockExportWholeRealmGeoJson.mockResolvedValue({
      filename: "draft-a-map.geojson",
      mapVersion: 3,
      geojson: { type: "FeatureCollection", features: [] },
    });

    const req = new NextRequest(
      "http://localhost:3000/api/map-render/draft-a/export.geojson?preview=tok123",
      { headers: { "if-none-match": '"whole-geojson-draft-1-v3"' } }
    );
    const res = await GET(req, { params: Promise.resolve({ realm: "draft-a" }) });

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(mockExportWholeRealmGeoJson).toHaveBeenCalledWith(expect.anything(), "draft-1");
  });

  it("returns 429 with Retry-After when rate limited", async () => {
    mockCheckRateLimit.mockReturnValue({ ok: false, retryAfterSec: 42 } as never);
    const req = new NextRequest("http://localhost:3000/api/map-render/aurelia/export.geojson");
    const res = await GET(req, { params: Promise.resolve({ realm: "aurelia" }) });

    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
