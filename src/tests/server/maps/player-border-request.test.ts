/**
 * A nation's owner files a border request through the border router: only their own shape, never directly, never
 * moving or overlapping a neighbour. Realm map access, PostGIS and the country sync are faked.
 */
jest.mock("~/env", () => ({ env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test" } }));
jest.mock("~/server/db", () => ({ db: {} }));
jest.mock("~/lib/cache", () => ({
  ...jest.requireActual("~/lib/cache"),
  invalidateCache: jest.fn().mockResolvedValue(undefined),
  rateLimiter: { check: jest.fn().mockResolvedValue({ success: true }), isEnabled: () => false },
}));
jest.mock("~/lib/country-geo", () => ({ __esModule: true, syncCountryGeometryFromMapLayer: jest.fn() }));
jest.mock("~/lib/maps/geo-validation", () => ({
  ...jest.requireActual("~/lib/maps/geo-validation"),
  validateGeometryValid: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("~/server/modules/realms/realms.map-access", () => ({
  realmMapAccess: jest.fn(async () => ({ canEdit: false, isFounder: false, reason: "Not a map editor" })),
}));

import type { Polygon } from "geojson";
import { createCallerFactory } from "~/server/api/trpc";
import { geoEditorBordersRouter } from "~/server/api/routers/geo/editor/borders";
import { createMockRouterContext } from "~/tests/helpers/router-context";

const rect = (x0: number, x1: number): Polygon => ({
  type: "Polygon",
  coordinates: [[[x0, 0], [x1, 0], [x1, 1], [x0, 1], [x0, 0]]],
});

function fakeDb({ owns, neighbours = [] }: { owns: boolean; neighbours?: { featureId: string; displayName: string; geometry: Polygon }[] }) {
  const create = jest.fn(async () => ({ id: "req1" }));
  const db = {
    realm: { findUnique: jest.fn(async () => ({ id: "r_eurth", slug: "eurth", archivedAt: null })) },
    mapLayer: {
      findFirst: jest.fn(async ({ where }: { where: { countryId?: string } }) =>
        where.countryId && !owns ? null : { id: "ml1", geometry: rect(0, 1), countryId: "c_own", displayName: "Aurelia", areaSqKm: 10 }
      ),
    },
    mapEditRequest: { create },
    $queryRawUnsafe: jest.fn(async () => neighbours),
  };
  return { db, create };
}

const callerFor = (db: object) =>
  createCallerFactory(geoEditorBordersRouter)(
    createMockRouterContext({
      db,
      auth: { userId: "clerk_player" },
      user: { id: "u_player", clerkUserId: "clerk_player", countryId: "c_own", role: { name: "user", level: 100 } },
      rateLimitIdentifier: `player_${Math.random()}`,
    }) as never
  );

const submit = (db: object, patch: Partial<{ applyDirectly: boolean; proposed: Polygon; neighborUpdates: { featureId: string; geometry: Polygon }[] }> = {}) =>
  callerFor(db).submitBorderEdit({
    featureId: "F",
    editSubtype: "vertex_edit",
    proposedGeometry: { ...(patch.proposed ?? rect(0, 0.9)) },
    applyDirectly: patch.applyDirectly ?? false,
    neighborUpdates: patch.neighborUpdates?.map((n) => ({ featureId: n.featureId, geometry: { ...n.geometry } })),
    realm: "eurth",
  });

describe("a player's own border request", () => {
  it("files a request for the realm's map editors to review", async () => {
    const { db, create } = fakeDb({ owns: true });
    expect(await submit(db)).toEqual(expect.objectContaining({ applied: false, editRequestId: "req1" }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ realmId: "r_eurth", status: "pending" }) }));
  });

  it("is never applied directly", async () => {
    const { db, create } = fakeDb({ owns: true });
    await expect(submit(db, { applyDirectly: true })).rejects.toThrow("goes to your realm's map editors");
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses a neighbour's border and an overlap with a neighbour", async () => {
    const urcea = { featureId: "U", displayName: "Urcea", geometry: rect(1, 2) };
    const { db, create } = fakeDb({ owns: true, neighbours: [urcea] });
    await expect(submit(db, { neighborUpdates: [{ featureId: "U", geometry: rect(1.1, 2) }] })).rejects.toThrow("not a neighbour's");
    await expect(submit(db, { proposed: rect(0, 1.5) })).rejects.toThrow("Your border overlaps Urcea");
    expect(create).not.toHaveBeenCalled();
  });

  it("refuses anyone who does not own the nation", async () => {
    const { db } = fakeDb({ owns: false });
    await expect(submit(db)).rejects.toThrow("only your own nation's border");
  });
});
