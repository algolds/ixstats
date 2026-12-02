/**
 * @jest-environment node
 */
import type { PrismaClient } from "@prisma/client";
import {
  cachedRender,
  clearRenderCaches,
  MAX_RENDER_TEXT_CHARS,
  renderRealmMap,
  type RenderedMapOutput,
} from "~/server/modules/maps/map-render";
import { createRenderLimiter, RenderBusyError } from "~/server/modules/maps/render-limits";
import {
  clearWholeMapExportCache,
  exportWholeRealmGeoJson,
  summarizeWholeRealmExport,
} from "~/server/modules/maps/whole-map-export";

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const output = (bytes: number): RenderedMapOutput => ({
  body: Buffer.alloc(bytes),
  contentType: "image/png",
  extension: "png",
  etag: '"e"',
});

describe("render concurrency limiter", () => {
  it("runs two at once, makes the third wait, and rejects with busy when the queue overflows", async () => {
    const limiter = createRenderLimiter(2, 1);
    const gates = [deferred(), deferred(), deferred()];
    const started: number[] = [];
    const job = (i: number) =>
      limiter.run(async () => {
        started.push(i);
        await gates[i]!.promise;
        return i;
      });

    const results = [job(0), job(1), job(2)];
    await tick();
    expect(started).toEqual([0, 1]);

    await expect(limiter.run(async () => 3)).rejects.toBeInstanceOf(RenderBusyError);

    gates[0]!.resolve();
    await tick();
    expect(started).toEqual([0, 1, 2]);
    gates[1]!.resolve();
    gates[2]!.resolve();
    await expect(Promise.all(results)).resolves.toEqual([0, 1, 2]);
  });
});

describe("render output cache", () => {
  beforeEach(() => clearRenderCaches());

  it("evicts the oldest outputs once the total bytes pass the cap", async () => {
    const mb = 1024 * 1024;
    const produce = jest.fn(async () => output(30 * mb));
    await cachedRender("a", true, produce);
    await cachedRender("b", true, produce);
    await cachedRender("c", true, produce); // 90 MB > 64 MB cap, so "a" is evicted
    expect(produce).toHaveBeenCalledTimes(3);

    await cachedRender("c", true, produce);
    await cachedRender("b", true, produce);
    expect(produce).toHaveBeenCalledTimes(3);
    await cachedRender("a", true, produce);
    expect(produce).toHaveBeenCalledTimes(4);
  });
});

describe("scene cache and text clamp", () => {
  beforeEach(() => clearRenderCaches());

  it("loads the map rows once per mapVersion across output variants and clamps free text", async () => {
    const findMany = jest.fn(async () => []);
    const db = {
      realm: { findUnique: jest.fn(async () => ({ name: "R", settings: {}, mapVersion: 1 })) },
      mapLayer: { findMany },
      mapLabel: { findMany: jest.fn(async () => []) },
      subdivision: { findMany: jest.fn(async () => []) },
      city: { findMany: jest.fn(async () => []) },
    } as unknown as PrismaClient;

    const long = "x".repeat(500);
    const a = await renderRealmMap(db, "r1", { format: "svg", title: long });
    await renderRealmMap(db, "r1", { format: "svg", title: "Other" });
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(a.body.toString("utf8")).not.toContain("x".repeat(MAX_RENDER_TEXT_CHARS + 1));
  });
});

describe("whole-map export visibility", () => {
  beforeEach(() => clearWholeMapExportCache());

  function exportDb() {
    const findMany = () => jest.fn(async (_args: { where?: object }) => []);
    const count = () => jest.fn(async (_args: { where?: object }) => 0);
    return {
      realm: { findUnique: jest.fn(async () => ({ slug: "r", name: "R", mapVersion: 2 })) },
      mapLayer: { findMany: findMany(), groupBy: jest.fn(async () => []) },
      subdivision: { findMany: findMany(), count: count() },
      city: { findMany: findMany(), count: count() },
      pointOfInterest: { findMany: findMany(), count: count() },
      namedRiver: { findMany: findMany(), count: count() },
      namedLake: { findMany: findMany(), count: count() },
      mapLabel: { findMany: findMany(), count: count() },
      transportRoute: { findMany: findMany(), count: count() },
    };
  }

  it("exports only approved labels and every route status, and builds once per mapVersion", async () => {
    const db = exportDb();
    const client = db as unknown as PrismaClient;
    await Promise.all([exportWholeRealmGeoJson(client, "r1"), exportWholeRealmGeoJson(client, "r1")]);
    await exportWholeRealmGeoJson(client, "r1");

    expect(db.mapLabel.findMany).toHaveBeenCalledTimes(1);
    expect(db.mapLabel.findMany.mock.calls[0]?.[0]).toMatchObject({ where: { status: "approved" } });
    const routeWhere = db.transportRoute.findMany.mock.calls[0]?.[0]?.where ?? {};
    expect(routeWhere).not.toHaveProperty("status");
  });

  it("counts only approved labels and every route status", async () => {
    const db = exportDb();
    await summarizeWholeRealmExport(db as unknown as PrismaClient, "r1");
    expect(db.mapLabel.count.mock.calls[0]?.[0]).toMatchObject({ where: { status: "approved" } });
    const routeWhere = db.transportRoute.count.mock.calls[0]?.[0]?.where ?? {};
    expect(routeWhere).not.toHaveProperty("status");
  });
});
