/** @jest-environment node */
jest.mock("~/env", () => ({ env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test" } }));
jest.mock("~/lib/cache", () => ({
  ...jest.requireActual("~/lib/cache"),
  invalidateCache: jest.fn().mockResolvedValue(undefined),
  rateLimiter: { check: jest.fn().mockResolvedValue({ success: true }), isEnabled: () => false },
}));

const realmMapAccessMock = jest.fn();
jest.mock("~/server/modules/realms/realms.map-access", () => ({
  realmMapAccess: (...a: unknown[]) => realmMapAccessMock(...a),
  hasMapPower: jest.requireActual("~/server/modules/realms/realms.map-access").hasMapPower,
}));

jest.mock("~/server/modules/realms", () => {
  const actual = jest.requireActual("~/server/modules/realms");
  return {
    ...actual,
    realmMapAccess: (...a: unknown[]) => realmMapAccessMock(...a),
  };
});

const resolveTileRealmMock = jest.fn();
jest.mock("~/server/modules/maps/realm-tile-access", () => ({
  ...jest.requireActual("~/server/modules/maps/realm-tile-access"),
  resolveTileRealm: (...a: unknown[]) => resolveTileRealmMock(...a),
}));

jest.mock("~/server/modules/maps/realm-rasters.serve", () => ({
  ...jest.requireActual("~/server/modules/maps/realm-rasters.serve"),
  serveRasterTile: jest.fn(async () => new Response(null, { status: 200 })),
  composeLandDemTile: jest.fn(async () => null),
}));

import type { PrismaClient } from "@prisma/client";
import { NextRequest } from "next/server";
import { createCallerFactory } from "~/server/api/trpc";
import { geoEditorBordersRouter } from "~/server/api/routers/geo/editor/borders";
import { geoEditorHistoryRouter } from "~/server/api/routers/geo/editor/history";
import { geoEditorDraftsRouter } from "~/server/api/routers/geo/editor/drafts";
import { geoEditorCheckpointsRouter } from "~/server/api/routers/geo/editor/checkpoints";
import { geoEditorBuildingRouter } from "~/server/api/routers/geo/editor/building";
import { geoEditorOutputRouter } from "~/server/api/routers/geo/editor/output";
import { geoEditorSyncRouter } from "~/server/api/routers/geo/editor/sync";
import { geoEditorCollabRouter } from "~/server/api/routers/geo/editor/collab";
import { geoEditorClimateRouter } from "~/server/api/routers/geo/editor/climate";
import {
  clearEventRealmCachesForTests,
  isPublicEventRealm,
} from "~/server/modules/maps/map-event-realm";
import { GET as getRasterTile } from "~/app/api/map-rasters/[realm]/[layer]/[version]/[z]/[x]/[y]/route";
import { createMockRouterContext } from "~/tests/helpers/router-context";

const square = {
  type: "Polygon" as const,
  coordinates: [
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0, 0],
    ] as [number, number][],
  ],
};

function makeDb(realmRow: { id: string; slug: string; status: string }) {
  return {
    realm: {
      findUnique: jest.fn(async () => realmRow),
    },
    mapLayer: {
      findFirst: jest.fn(async (): Promise<{ id: string; countryId: string } | null> => null),
      findMany: jest.fn(async () => []),
    },
    country: {
      findFirst: jest.fn(async () => null),
    },
    mapChangeLog: {
      findMany: jest.fn(async () => []),
      findFirst: jest.fn(async () => ({
        id: "chg_1",
        realmId: realmRow.id,
        countryId: "c_other",
        kind: "shape",
        summary: "Other nation",
        userId: "u_other",
        createdAt: new Date(),
        revertedAt: null,
        features: [],
        before: [],
        after: [],
      })),
    },
  };
}

function makeCtx(db: object, userId = "u_user") {
  return createMockRouterContext({
    db,
    auth: { userId: `clerk_${userId}` },
    user: {
      id: userId,
      clerkUserId: `clerk_${userId}`,
      countryId: "c_own",
      role: { name: "user", level: 100 },
    },
    rateLimitIdentifier: `gate_${Math.random()}`,
  }) as never;
}

describe("geoEditor router security & granular power gates", () => {
  const activeRealm = { id: "r_eurth", slug: "eurth", status: "active" };

  beforeEach(() => {
    jest.clearAllMocks();
    clearEventRealmCachesForTests();
  });

  it("blocks non-editors across history, drafts, checkpoints, building, output, sync, and collab", async () => {
    realmMapAccessMock.mockResolvedValue({
      canEdit: false,
      isFounder: false,
      mapPowers: {
        map_import: false,
        map_revert: false,
        map_approve: false,
        map_generate: false,
        map_coastline: false,
        map_delete_shape: false,
        map_restore_checkpoint: false,
      },
      reason: "Not a map editor",
    });
    const db = makeDb(activeRealm);

    await expect(
      createCallerFactory(geoEditorHistoryRouter)(makeCtx(db)).revertMapChange({
        realm: "eurth",
        entryId: "chg_1",
      })
    ).rejects.toThrow(/permission|not allowed|forbidden|own/i);

    await expect(
      createCallerFactory(geoEditorDraftsRouter)(makeCtx(db)).listDrafts({ realm: "eurth" })
    ).rejects.toThrow("Not a map editor");

    await expect(
      createCallerFactory(geoEditorCheckpointsRouter)(makeCtx(db)).listCheckpoints({
        realm: "eurth",
      })
    ).rejects.toThrow("Not a map editor");

    await expect(
      createCallerFactory(geoEditorOutputRouter)(makeCtx(db)).deleteMapStyle({
        realm: "eurth",
        styleId: "political",
      })
    ).rejects.toThrow("Not a map editor");

    await expect(
      createCallerFactory(geoEditorSyncRouter)(makeCtx(db)).updateRealmFactsSource({
        realm: "eurth",
        factsSource: "map",
      })
    ).rejects.toThrow("Not a map editor");

    await expect(
      createCallerFactory(geoEditorCollabRouter)(makeCtx(db)).listMapNotes({ realm: "eurth" })
    ).rejects.toThrow("Not a map editor");
  });

  it("enforces granular map powers for splitCountry, mergeCountries, restoreCheckpoint, and editCoastline", async () => {
    // Officer has `map` access, but lacks all granular sub-powers
    realmMapAccessMock.mockResolvedValue({
      canEdit: true,
      isFounder: false,
      mapPowers: {
        map_import: false,
        map_revert: false,
        map_approve: false,
        map_generate: false,
        map_coastline: false,
        map_delete_shape: false,
        map_restore_checkpoint: false,
      },
      reason: null,
    });
    const db = makeDb(activeRealm);

    await expect(
      createCallerFactory(geoEditorBordersRouter)(makeCtx(db)).splitCountry({
        realm: "eurth",
        featureId: "f1",
        splitLine: [
          [0, 0],
          [1, 1],
        ],
        nameA: "North",
        nameB: "South",
      })
    ).rejects.toThrow(/delete|permission|power/i);

    await expect(
      createCallerFactory(geoEditorBordersRouter)(makeCtx(db)).mergeCountries({
        realm: "eurth",
        featureIds: ["f1", "f2"],
        newName: "United",
      })
    ).rejects.toThrow(/delete|permission|power/i);

    await expect(
      createCallerFactory(geoEditorCheckpointsRouter)(makeCtx(db)).restoreCheckpoint({
        realm: "eurth",
        checkpointId: "cp1",
      })
    ).rejects.toThrow(/checkpoint/i);

    await expect(
      createCallerFactory(geoEditorBuildingRouter)(makeCtx(db)).editCoastline({
        realm: "eurth",
        operation: "grow",
        geometry: square,
      })
    ).rejects.toThrow(/coastline/i);
  });

  it("blocks player border edit sessions on archived and private map_draft realms", async () => {
    realmMapAccessMock.mockResolvedValue({
      canEdit: false,
      isFounder: false,
      mapPowers: {
        map_import: false,
        map_revert: false,
        map_approve: false,
        map_generate: false,
        map_coastline: false,
        map_delete_shape: false,
        map_restore_checkpoint: false,
      },
      reason: "Not a map editor",
    });

    const archivedDb = makeDb({
      id: "r_arch",
      slug: "old",
      status: "archived",
    });
    archivedDb.mapLayer.findFirst.mockResolvedValue({ id: "ml1", countryId: "c_own" });
    await expect(
      createCallerFactory(geoEditorBordersRouter)(makeCtx(archivedDb)).startBorderEditSession({
        realm: "old",
        featureId: "f1",
      })
    ).rejects.toThrow(/archived|preview-only/i);

    const draftDb = makeDb({
      id: "r_draft",
      slug: "eurth-draft-1",
      status: "map_draft",
    });
    draftDb.mapLayer.findFirst.mockResolvedValue({ id: "ml1", countryId: "c_own" });
    await expect(
      createCallerFactory(geoEditorBordersRouter)(makeCtx(draftDb)).startBorderEditSession({
        realm: "eurth-draft-1",
        featureId: "f1",
      })
    ).rejects.toThrow(/not found|archived|preview-only/i);

    // Explicit unknown realm slug throws NOT_FOUND rather than falling back to Ixnay
    const missingDb = makeDb(activeRealm);
    missingDb.realm.findUnique.mockResolvedValue(null as never);
    await expect(
      createCallerFactory(geoEditorBordersRouter)(makeCtx(missingDb)).startBorderEditSession({
        realm: "no-such-realm",
        featureId: "f1",
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("lists the climate check only for a holder of map_coastline, on Ixnay too", async () => {
    const officer = (map_coastline: boolean) => ({
      canEdit: true,
      isFounder: false,
      mapPowers: { map_coastline },
      reason: null,
    });
    const check = (realm: { id: string; slug: string; status: string }) =>
      createCallerFactory(geoEditorClimateRouter)(makeCtx(makeDb(realm))).climateCheck({
        realm: realm.slug,
      });

    realmMapAccessMock.mockResolvedValue(officer(false));
    await expect(check(activeRealm)).rejects.toMatchObject({ code: "FORBIDDEN" });

    realmMapAccessMock.mockResolvedValue(officer(true));
    await expect(check({ id: "default", slug: "ixnay", status: "active" })).resolves.toEqual({
      total: 0,
      places: [],
    });
  });

  it("rejects out-of-bounds or empty GeoJSON on border mutations and enforces granular transform/revert/draft-preview gates", async () => {
    realmMapAccessMock.mockResolvedValue({
      canEdit: true,
      isFounder: false,
      mapPowers: {
        map_import: false,
        map_revert: true,
        map_approve: false,
        map_generate: false,
        map_coastline: false,
        map_delete_shape: false,
        map_restore_checkpoint: false,
      },
      reason: null,
    });
    const db = makeDb(activeRealm);

    // +360° longitude and empty coordinates rejected by Zod before PostGIS
    await expect(
      createCallerFactory(geoEditorBordersRouter)(makeCtx(db)).submitBorderEdit({
        realm: "eurth",
        featureId: "f1",
        editSubtype: "vertex_edit",
        proposedGeometry: {
          type: "Polygon",
          coordinates: [[[360, 0], [361, 0], [361, 1], [360, 0]]],
        },
      })
    ).rejects.toThrow(/WGS84|bounds/i);

    await expect(
      createCallerFactory(geoEditorBordersRouter)(makeCtx(db)).repairBorderGeometry({
        geometry: { type: "Polygon", coordinates: [] },
      })
    ).rejects.toThrow();

    // transformArea with includeLandAndTerrain=true requires map_coastline
    await expect(
      createCallerFactory(geoEditorBuildingRouter)(makeCtx(db)).transformArea({
        realm: "eurth",
        featureIds: ["f1"],
        translateLng: 1,
        includeLandAndTerrain: true,
      })
    ).rejects.toThrow(/coastline/i);

    // revertMapChange blocks coastline/checkpoint/delete-shape reverts for officers lacking those powers
    db.mapChangeLog.findFirst.mockResolvedValueOnce({
      id: "chg_coast",
      realmId: activeRealm.id,
      countryId: null,
      kind: "coastline",
      summary: "Grew coastline",
      userId: "clerk_u_user",
      createdAt: new Date(),
      revertedAt: null,
      features: [],
      before: {},
      after: {},
    } as never);
    await expect(
      createCallerFactory(geoEditorHistoryRouter)(makeCtx(db)).revertMapChange({
        realm: "eurth",
        entryId: "chg_coast",
      })
    ).rejects.toThrow(/coastline/i);

    db.mapChangeLog.findFirst.mockResolvedValueOnce({
      id: "chg_cp",
      realmId: activeRealm.id,
      countryId: null,
      kind: "checkpoint-restored",
      summary: "Restored checkpoint",
      userId: "clerk_u_user",
      createdAt: new Date(),
      revertedAt: null,
      features: [],
      before: {},
      after: {},
    } as never);
    await expect(
      createCallerFactory(geoEditorHistoryRouter)(makeCtx(db)).revertMapChange({
        realm: "eurth",
        entryId: "chg_cp",
      })
    ).rejects.toThrow(/checkpoint/i);

    // updateDraftPreview rejects non-creator non-founder officers
    const draftDb = {
      ...db,
      mapDraft: {
        findUnique: jest.fn(async () => null),
        findFirst: jest.fn(async () => ({ createdBy: "clerk_other_officer" })),
      },
    };
    await expect(
      createCallerFactory(geoEditorDraftsRouter)(makeCtx(draftDb)).updateDraftPreview({
        realm: "eurth",
        draftId: "d_1",
        scope: "realm",
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // mapHistory omits raw Clerk userId from returned items
    db.mapChangeLog.findMany.mockResolvedValueOnce([
      {
        id: "chg_hist",
        userId: "clerk_secret_123",
        countryId: "c1",
        kind: "shape",
        summary: "Edited border",
        groupId: null,
        createdAt: new Date(),
        revertedAt: null,
      },
    ] as never);
    const histDb = {
      ...db,
      user: { findMany: jest.fn(async () => [{ clerkUserId: "clerk_secret_123", forumUsername: "Alice", country: null }]) },
    };
    const hist = await createCallerFactory(geoEditorHistoryRouter)(makeCtx(histDb)).mapHistory({
      realm: "eurth",
    });
    expect(hist.items).toHaveLength(1);
    expect(hist.items[0]?.byName).toBe("Alice");
    expect("userId" in (hist.items[0] as Record<string, unknown>)).toBe(false);
  });
});

describe("isPublicEventRealm (public SSE realm filter)", () => {
  beforeEach(() => clearEventRealmCachesForTests());

  it("allows only published realms and filters draft, map_draft, generating, and missing realms", async () => {
    const rows: Record<string, { status: string } | null> = {
      r_active: { status: "active" },
      r_arch: { status: "archived" },
      r_draft: { status: "draft" },
      r_gen: { status: "generating" },
      r_map_draft: { status: "map_draft" },
      r_missing: null,
    };
    const db = {
      realm: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => rows[where.id] ?? null),
      },
    } as never as PrismaClient;

    expect(await isPublicEventRealm(db, "r_active")).toBe(true);
    expect(await isPublicEventRealm(db, "r_arch")).toBe(true);
    expect(await isPublicEventRealm(db, "r_draft")).toBe(false);
    expect(await isPublicEventRealm(db, "r_gen")).toBe(false);
    expect(await isPublicEventRealm(db, "r_map_draft")).toBe(false);
    expect(await isPublicEventRealm(db, "r_missing")).toBe(false);
  });
});

describe("GET /api/map-rasters land=1 preview token forwarding", () => {
  beforeEach(() => jest.clearAllMocks());

  it("forwards the preview token to resolveTileRealm on DEM ?land=1 requests", async () => {
    resolveTileRealmMock.mockResolvedValue(null);
    const req = new NextRequest(
      "http://localhost/api/map-rasters/my-draft/dem/0123456789abcdef/0/0/0?land=1&preview=secret-tok"
    );
    const res = await getRasterTile(req, {
      params: Promise.resolve({
        realm: "my-draft",
        layer: "dem",
        version: "0123456789abcdef",
        z: "0",
        x: "0",
        y: "0",
      }),
    });
    expect(res.status).toBe(404);
    expect(resolveTileRealmMock).toHaveBeenCalledWith("my-draft", "secret-tok");
  });
});
