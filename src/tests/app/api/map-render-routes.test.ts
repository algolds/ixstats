/** @jest-environment node */
const realmFindUnique = jest.fn();
jest.mock("~/server/db", () => ({
  db: { realm: { findUnique: (a: unknown) => realmFindUnique(a) } },
}));

const resolveTileRealm = jest.fn();
jest.mock("~/server/modules/maps/realm-tile-access", () => ({
  PRIVATE_TILE_CACHE: "private, no-store",
  resolveTileRealm: (...a: unknown[]) => resolveTileRealm(...a),
}));

const checkMapRenderRateLimit = jest.fn();
const renderRealmMap = jest.fn();
const renderNationAutoMap = jest.fn();
const cachedRender = jest.fn(async (_key: string, _pub: boolean, fn: () => Promise<unknown>) =>
  fn()
);

jest.mock("~/server/modules/maps/map-render", () => {
  const actual = jest.requireActual("~/server/modules/maps/map-render");
  return {
    ...actual,
    checkMapRenderRateLimit: (...a: unknown[]) => checkMapRenderRateLimit(...a),
    renderRealmMap: (...a: unknown[]) => renderRealmMap(...a),
    renderNationAutoMap: (...a: unknown[]) => renderNationAutoMap(...a),
    cachedRender: (...a: unknown[]) => cachedRender(...(a as [string, boolean, () => Promise<unknown>])),
  };
});

import { NextRequest } from "next/server";
import { GET as getRealmRender } from "~/app/api/map-render/[realm]/route";
import { GET as getNationRender } from "~/app/api/map-render/[realm]/nation/[nation]/route";
import { computeRenderEtag, RenderBusyError } from "~/server/modules/maps/map-render";

describe("GET /api/map-render/[realm] and /nation/[nation]", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    checkMapRenderRateLimit.mockReturnValue({ ok: true });
    realmFindUnique.mockResolvedValue({ mapVersion: 7 });
    renderRealmMap.mockResolvedValue({
      body: Buffer.from("PNGDATA"),
      contentType: "image/png",
      extension: "png",
    });
    renderNationAutoMap.mockResolvedValue({
      body: Buffer.from("<svg/>"),
      contentType: "image/svg+xml",
      extension: "svg",
    });
  });

  it("returns 429 with Retry-After when rate-limited", async () => {
    checkMapRenderRateLimit.mockReturnValue({ ok: false, retryAfterSec: 45 });
    const res = await getRealmRender(new NextRequest("http://localhost/api/map-render/ixnay"), {
      params: Promise.resolve({ realm: "ixnay" }),
    });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("45");
    expect(resolveTileRealm).not.toHaveBeenCalled();
  });

  it("returns 404 when realm is inaccessible or unknown", async () => {
    resolveTileRealm.mockResolvedValue(null);
    const res = await getRealmRender(new NextRequest("http://localhost/api/map-render/ghost"), {
      params: Promise.resolve({ realm: "ghost" }),
    });
    expect(res.status).toBe(404);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("returns 304 Not Modified for public realms when If-None-Match matches ETag", async () => {
    resolveTileRealm.mockResolvedValue({ id: "r_pub", access: "public" });
    const first = await getRealmRender(new NextRequest("http://localhost/api/map-render/eurth"), {
      params: Promise.resolve({ realm: "eurth" }),
    });
    expect(first.status).toBe(200);
    const etag = first.headers.get("ETag")!;
    expect(etag).toBeTruthy();

    const second = await getRealmRender(
      new NextRequest("http://localhost/api/map-render/eurth", {
        headers: { "if-none-match": etag },
      }),
      { params: Promise.resolve({ realm: "eurth" }) }
    );
    expect(second.status).toBe(304);
    expect(renderRealmMap).toHaveBeenCalledTimes(1);
  });

  it("never returns 304 and enforces private cache headers for private/draft realms", async () => {
    resolveTileRealm.mockResolvedValue({ id: "r_draft", access: "private" });
    const first = await getRealmRender(
      new NextRequest("http://localhost/api/map-render/draft?preview=tok"),
      { params: Promise.resolve({ realm: "draft" }) }
    );
    expect(first.status).toBe(200);
    expect(first.headers.get("Cache-Control")).toBe("private, no-store");
    const etag = first.headers.get("ETag")!;

    const second = await getRealmRender(
      new NextRequest("http://localhost/api/map-render/draft?preview=tok", {
        headers: { "if-none-match": etag },
      }),
      { params: Promise.resolve({ realm: "draft" }) }
    );
    expect(second.status).toBe(200);
    expect(renderRealmMap).toHaveBeenCalledTimes(2);
  });

  it("sets Content-Disposition attachment when download=1 and returns 503 on RenderBusyError", async () => {
    resolveTileRealm.mockResolvedValue({ id: "r_pub", access: "public" });
    const dl = await getRealmRender(
      new NextRequest("http://localhost/api/map-render/eurth?template=atlas-page&download=1"),
      { params: Promise.resolve({ realm: "eurth" }) }
    );
    expect(dl.headers.get("Content-Disposition")).toBe(
      'attachment; filename="eurth-atlas-page.png"'
    );

    renderRealmMap.mockRejectedValueOnce(new RenderBusyError(12));
    const busy = await getRealmRender(new NextRequest("http://localhost/api/map-render/eurth"), {
      params: Promise.resolve({ realm: "eurth" }),
    });
    expect(busy.status).toBe(503);
    expect(busy.headers.get("Retry-After")).toBe("12");
  });

  it("handles nation auto-map 404, 304 ETag, and download header", async () => {
    resolveTileRealm.mockResolvedValue({ id: "r_pub", access: "public" });
    const expectedEtag = computeRenderEtag("r_pub", 7, {
      nation: "aurelia",
      kind: "detail",
      format: "svg",
      styleId: undefined,
    });

    const notMod = await getNationRender(
      new NextRequest("http://localhost/api/map-render/eurth/nation/aurelia?kind=detail&format=svg", {
        headers: { "if-none-match": expectedEtag },
      }),
      { params: Promise.resolve({ realm: "eurth", nation: "aurelia" }) }
    );
    expect(notMod.status).toBe(304);
    expect(renderNationAutoMap).not.toHaveBeenCalled();

    const ok = await getNationRender(
      new NextRequest(
        "http://localhost/api/map-render/eurth/nation/aurelia?kind=detail&format=svg&download=1"
      ),
      { params: Promise.resolve({ realm: "eurth", nation: "aurelia" }) }
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Content-Disposition")).toBe(
      'attachment; filename="aurelia-detail.svg"'
    );

    renderNationAutoMap.mockResolvedValueOnce(null);
    const missing = await getNationRender(
      new NextRequest("http://localhost/api/map-render/eurth/nation/nowhere"),
      { params: Promise.resolve({ realm: "eurth", nation: "nowhere" }) }
    );
    expect(missing.status).toBe(404);
  });
});
