/**
 * @jest-environment node
 */
import type { PrismaClient } from "@prisma/client";
import { MAP_DRAFT_REALM_STATUS } from "~/lib/realms/realm-ids";
import {
  expandOfficerMapPowers,
  MAP_CLASSIC_POWERS,
  MAP_SCOPED_FLAG,
} from "~/lib/realms/realm-region";
import { matchesIfNoneMatch } from "~/server/modules/maps/map-render";
import { syncNationIdentityFromMap } from "~/server/modules/maps/nation-sync";
import { createNationShape, deleteNationShape } from "~/server/modules/maps/map-building";
import { autoMatchRealmWikiLinks } from "~/server/modules/maps/wiki-link-sync";
import {
  applySnapshotToRealm,
  LiveMapChangedError,
  type RealmMapSnapshot,
} from "~/server/modules/maps/map-snapshot";
import { reconstructSnapshotAtDate } from "~/server/modules/maps/map-checkpoints";
import { revertMapChange } from "~/server/modules/maps/map-change-log";
import { canViewMapDraftRealm } from "~/server/modules/realms/realms.context";
import {
  broadcastEditorPresence,
  broadcastMapNotesUpdate,
  broadcastMapUpdate,
  mapUpdateBus,
} from "~/lib/maps/map-update-bus";
import {
  clearAllPresenceForTests,
  heartbeatEditorPresence,
  listRealmPresence,
  opaquePresenceId,
} from "~/server/modules/maps/editor-presence";
import { notifyMapRequestReviewed } from "~/server/modules/maps/request-notifications";

jest.mock("~/server/shared/map-invalidation", () => ({
  invalidateRealmMap: jest.fn(async () => 1),
  onMapInvalidated: jest.fn(() => () => undefined),
}));

jest.mock("~/lib/country-geo", () => ({
  syncCountryGeometryFromMapLayer: jest.fn(async () => undefined),
}));

jest.mock("~/server/modules/maps/measured-facts", () => ({
  syncMeasuredFactsToCountry: jest.fn(async () => ({ applied: false })),
}));

const SQUARE = {
  type: "Polygon" as const,
  coordinates: [
    [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
      [0, 0],
    ],
  ],
};

describe("Audit regressions: granular officer map powers & ETag matching", () => {
  it("preserves all 4 classic powers when adding a founder-only power without map_scoped", () => {
    const expanded = expandOfficerMapPowers(["map", "map_coastline"]);
    for (const p of MAP_CLASSIC_POWERS) {
      expect(expanded).toContain(p);
    }
    expect(expanded).toContain("map_coastline");
    expect(expanded).not.toContain("map_delete_shape");
  });

  it("drops classic powers when map_scoped is explicitly set", () => {
    const expanded = expandOfficerMapPowers(["map", MAP_SCOPED_FLAG, "map_coastline"]);
    expect(expanded).toEqual(["map_coastline"]);
  });

  it("matches strong, weak, comma-separated, and wildcard If-None-Match headers", () => {
    expect(matchesIfNoneMatch('"abc"', '"abc"')).toBe(true);
    expect(matchesIfNoneMatch('W/"abc"', '"abc"')).toBe(true);
    expect(matchesIfNoneMatch('"other", W/"abc", "z"', '"abc"')).toBe(true);
    expect(matchesIfNoneMatch("*", '"abc"')).toBe(true);
    expect(matchesIfNoneMatch('"xyz"', '"abc"')).toBe(false);
    expect(matchesIfNoneMatch(null, '"abc"')).toBe(false);
  });

  it("skips review notifications for system-submitted map edit requests", async () => {
    const create = jest.fn();
    const sent = await notifyMapRequestReviewed(
      { notification: { create } as never },
      { id: "e-1", userId: "system", countryId: "c-1", editType: "city", operation: "create" },
      "approved",
      "Auto"
    );
    expect(sent).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });
});

describe("Audit regressions: claimed nation identity, URL validation & draft deferral", () => {
  const buildIdentityDb = (opts: { ownerUserId: string | null; realmStatus?: string }) => {
    const countryUpdate = jest.fn(async () => ({ id: "c-1" }));
    const layerUpdate = jest.fn(async () => ({ id: "ml-1" }));
    const logCreate = jest.fn(async () => ({ id: "chg-1" }));
    const mainLayer = {
      id: "ml-1",
      featureId: "solaria",
      displayName: "Solaria",
      countryId: "c-1",
      properties: { fill: "#3b82f6" },
      country: {
        id: "c-1",
        realmId: "realm-1",
        name: "Solaria",
        slug: "solaria",
        flag: "https://ixwiki.com/flag.png",
        ownerUserId: opts.ownerUserId,
      },
    };
    const db = {
      realm: {
        findUnique: jest.fn(async () => ({ status: opts.realmStatus ?? "active" })),
      },
      mapLayer: {
        findFirst: jest.fn(async () => mainLayer),
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          featureId: where.id === "ml-1" ? "solaria" : "solaria-island",
          properties: { fill: "#3b82f6" },
        })),
        findMany: jest.fn(async () => [
          { id: "ml-2", featureId: "solaria-island", properties: { fill: "#3b82f6" } },
        ]),
        update: layerUpdate,
      },
      country: {
        findFirst: jest.fn(async () => null),
        findUnique: jest.fn(async () => mainLayer.country),
        update: countryUpdate,
      },
      nationalIdentity: {
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      mapChangeLog: {
        create: logCreate,
      },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          mapLayer: { update: layerUpdate },
          country: { update: countryUpdate },
          nationalIdentity: { updateMany: jest.fn(async () => ({ count: 1 })) },
        })
      ),
    } as unknown as PrismaClient;
    return { db, countryUpdate, layerUpdate };
  };

  it("blocks non-founder officers from renaming or re-flagging a player-claimed nation, while allowing fillColor", async () => {
    const { db, layerUpdate } = buildIdentityDb({ ownerUserId: "user-owner" });

    await expect(
      syncNationIdentityFromMap(
        db,
        "realm-1",
        "clerk-officer",
        { featureId: "solaria", name: "Hijacked" },
        { isFounder: false, actorUserId: "user-officer" }
      )
    ).rejects.toThrow("Only the nation's owner");

    await expect(
      syncNationIdentityFromMap(
        db,
        "realm-1",
        "clerk-officer",
        { featureId: "solaria", flag: "https://example.com/hijack.png" },
        { isFounder: false, actorUserId: "user-officer" }
      )
    ).rejects.toThrow("Only the nation's owner");

    const recolored = await syncNationIdentityFromMap(
      db,
      "realm-1",
      "clerk-officer",
      { featureId: "solaria", fillColor: "#22c55e" },
      { isFounder: false, actorUserId: "user-officer" }
    );
    expect(recolored).not.toBeNull();
    expect(recolored?.featureId).toBe("solaria");
    expect(recolored?.fillColor).toBe("#22c55e");
    // Sibling shape ml-2 is updated alongside ml-1
    expect(layerUpdate).toHaveBeenCalledTimes(2);
  });

  it("rejects unsafe flag URLs like javascript: and http://", async () => {
    const { db } = buildIdentityDb({ ownerUserId: null });

    await expect(
      syncNationIdentityFromMap(
        db,
        "realm-1",
        "clerk-founder",
        { featureId: "solaria", flag: "javascript:alert(1)" },
        { isFounder: true, actorUserId: "user-founder" }
      )
    ).rejects.toThrow("https://");

    await expect(
      syncNationIdentityFromMap(
        db,
        "realm-1",
        "clerk-founder",
        { featureId: "solaria", flag: "http://insecure.example/flag.png" },
        { isFounder: true, actorUserId: "user-founder" }
      )
    ).rejects.toThrow("https://");
  });

  it("defers live Country updates when editing nation identity inside a map_draft realm", async () => {
    const { db, countryUpdate, layerUpdate } = buildIdentityDb({
      ownerUserId: "user-owner",
      realmStatus: MAP_DRAFT_REALM_STATUS,
    });

    const result = await syncNationIdentityFromMap(
      db,
      "draft-realm-1",
      "clerk-founder",
      { featureId: "solaria", name: "New Solaria", fillColor: "#10b981" },
      { isFounder: true, actorUserId: "user-founder" }
    );
    expect(result?.name).toBe("New Solaria");
    expect(layerUpdate).toHaveBeenCalled();
    expect(countryUpdate).not.toHaveBeenCalled();
  });
});

describe("Audit regressions: cross-realm IDOR & draft isolation", () => {
  it("rejects linking a newly drawn nation shape to a country outside the realm", async () => {
    const db = {
      realm: { findUnique: jest.fn(async () => ({ status: "active", settings: {} })) },
      mapDraft: { findUnique: jest.fn(async () => null) },
      mapLayer: { findMany: jest.fn(async () => []) },
      country: { findFirst: jest.fn(async () => null) },
    } as unknown as PrismaClient;

    await expect(
      createNationShape(db, "realm-a", "clerk-1", {
        name: "Intruder",
        geometry: SQUARE,
        snapToleranceDeg: 0,
        countryId: "country-from-realm-b",
      })
    ).rejects.toThrow("does not belong to this realm");
  });

  it("always scopes wiki link sync queries by realmId and main namespace 0", async () => {
    const cityFindMany = jest.fn(async () => []);
    const poiFindMany = jest.fn(async () => []);
    const riverFindMany = jest.fn(async () => []);
    const lakeFindMany = jest.fn(async () => []);
    const wikiFindMany = jest.fn(async () => []);
    const db = {
      country: { findMany: jest.fn(async () => []) },
      city: { findMany: cityFindMany },
      pointOfInterest: { findMany: poiFindMany },
      namedRiver: { findMany: riverFindMany },
      namedLake: { findMany: lakeFindMany },
      wikiArticle: { findMany: wikiFindMany },
    } as unknown as PrismaClient;

    await autoMatchRealmWikiLinks(db, "realm-a", { countryId: "foreign-country", dryRun: true });

    expect(cityFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          countryId: "foreign-country",
          country: { realmId: "realm-a" },
        }),
      })
    );
    expect(poiFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          countryId: "foreign-country",
          country: { realmId: "realm-a" },
        }),
      })
    );
    expect(riverFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ realmId: "realm-a" }, { country: { realmId: "realm-a" } }],
        }),
      })
    );
    expect(lakeFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [{ realmId: "realm-a" }, { country: { realmId: "realm-a" } }],
        }),
      })
    );
    expect(wikiFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ namespace: 0 }) })
    );
  });

  it("defers live Subdivision deletes when deleting a nation shape inside a map_draft realm", async () => {
    const subDeleteMany = jest.fn();
    const layerDelete = jest.fn(async () => ({ id: "ml-draft" }));
    const txObj = {
      mapLayer: {
        findUnique: jest.fn(async () => ({ id: "ml-draft", featureId: "solaria" })),
        delete: layerDelete,
      },
      subdivision: { deleteMany: subDeleteMany },
      city: { updateMany: jest.fn() },
      pointOfInterest: { updateMany: jest.fn() },
      peak: { updateMany: jest.fn() },
      storyPin: { updateMany: jest.fn() },
      mapChangeLog: { create: jest.fn(async () => ({ id: "chg-del" })) },
    };
    const db = {
      realm: { findUnique: jest.fn(async () => ({ status: MAP_DRAFT_REALM_STATUS })) },
      mapLayer: {
        findFirst: jest.fn(async () => ({
          id: "ml-draft",
          featureId: "solaria",
          displayName: "Solaria",
          countryId: "c-1",
        })),
        findUnique: txObj.mapLayer.findUnique,
        findMany: jest.fn(async () => [{ id: "ml-draft", featureId: "solaria" }]),
        delete: layerDelete,
      },
      subdivision: {
        findMany: jest.fn(async () => []),
        deleteMany: subDeleteMany,
        count: jest.fn(async () => 0),
      },
      city: { count: jest.fn(async () => 0) },
      mapChangeLog: { create: jest.fn(async () => ({ id: "chg-del" })) },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(txObj)),
    } as unknown as PrismaClient;

    const res = await deleteNationShape(db, "draft-1", "solaria", "clerk-1");
    expect(res?.deletedFeatureId).toBe("solaria");
    expect(layerDelete).toHaveBeenCalledTimes(1);
    expect(subDeleteMany).not.toHaveBeenCalled();

    // A nation with regions: the draft can't carry them, so the delete is refused rather than half-applied
    (db.subdivision.count as jest.Mock).mockResolvedValueOnce(3);
    await expect(deleteNationShape(db, "draft-1", "solaria", "clerk-1")).rejects.toThrow(
      /live map/
    );
    expect(layerDelete).toHaveBeenCalledTimes(1);
  });
});

describe("Audit regressions: snapshot reactivation, revert guards & history reconstruction", () => {
  it("reactivates an existing isActive=false MapLayer row instead of calling create (no P2002)", async () => {
    const layerUpdate = jest.fn(async () => ({ id: "ml-inactive" }));
    const layerCreate = jest.fn(async () => ({ id: "ml-new" }));
    const inactiveLayer = {
      id: "ml-inactive",
      layerType: "political",
      featureId: "solaria",
      countryId: "c-1",
      isActive: false,
    };
    const tx = {
      $executeRaw: jest.fn(async () => 0),
      mapLayer: {
        count: jest.fn(async () => 0),
        findMany: jest.fn(async () => [inactiveLayer]),
        update: layerUpdate,
        create: layerCreate,
        deleteMany: jest.fn(async () => ({ count: 0 })),
      },
      mapLabel: {
        count: jest.fn(async () => 0),
        findMany: jest.fn(async () => []),
        create: jest.fn(),
        deleteMany: jest.fn(async () => ({ count: 0 })),
      },
      subdivision: {
        findMany: jest.fn(async () => []),
        update: jest.fn(),
        create: jest.fn(),
        deleteMany: jest.fn(async () => ({ count: 0 })),
      },
      city: {
        findMany: jest.fn(async () => []),
        update: jest.fn(),
        create: jest.fn(),
        deleteMany: jest.fn(async () => ({ count: 0 })),
      },
      pointOfInterest: {
        findMany: jest.fn(async () => []),
        update: jest.fn(),
        create: jest.fn(),
        deleteMany: jest.fn(async () => ({ count: 0 })),
      },
      peak: {
        findMany: jest.fn(async () => []),
        update: jest.fn(),
        create: jest.fn(),
        deleteMany: jest.fn(async () => ({ count: 0 })),
      },
      storyPin: {
        findMany: jest.fn(async () => []),
        update: jest.fn(),
        create: jest.fn(),
        deleteMany: jest.fn(async () => ({ count: 0 })),
      },
      mapChangeLog: {
        create: jest.fn(async () => ({ id: "chg-snap" })),
      },
    };
    const db = {
      mapLayer: tx.mapLayer,
      mapLabel: tx.mapLabel,
      subdivision: tx.subdivision,
      city: tx.city,
      pointOfInterest: tx.pointOfInterest,
      peak: tx.peak,
      storyPin: tx.storyPin,
      $transaction: jest.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaClient;

    const snap: RealmMapSnapshot = {
      version: 1,
      capturedAt: new Date().toISOString(),
      layers: [
        {
          layerType: "political",
          featureId: "solaria",
          countryId: "c-1",
          displayName: "Solaria",
          geometry: SQUARE,
          properties: { fill: "#3b82f6" },
          areaSqKm: 100,
          centroid: [1, 1],
          boundingBox: [0, 0, 2, 2],
          neighbors: null,
          isActive: true,
        },
      ],
      labels: [],
    };

    await applySnapshotToRealm(db, "realm-1", snap, {
      userId: "clerk-founder",
      kind: "checkpoint-restored",
      summary: "Restore test",
    });

    expect(layerUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "ml-inactive" },
        data: expect.objectContaining({ isActive: true }),
      })
    );
    expect(layerCreate).not.toHaveBeenCalled();
  });

  it("blocks reverting a redo row, archived realm edits, and another nation's edit by a non-editor", async () => {
    const makeDb = (row: Record<string, unknown>, realmStatus = "active") =>
      ({
        mapChangeLog: {
          findFirst: jest.fn(async () => row),
          findMany: jest.fn(async () => [row]),
          updateMany: jest.fn(async () => ({ count: 1 })),
        },
        realm: {
          findUnique: jest.fn(async () => ({ id: "r-1", status: realmStatus })),
        },
      }) as unknown as PrismaClient;

    // Redo row cannot be reverted
    const redoRes = await revertMapChange(
      makeDb({
        id: "chg-redo",
        realmId: "r-1",
        userId: "u-1",
        countryId: "c-1",
        kind: "redo",
        groupId: null,
        revertedAt: null,
        features: [],
        before: {},
        after: {},
      }),
      "chg-redo",
      { userId: "u-1", isRealmEditor: true, realmId: "r-1" }
    );
    expect(redoRes).toEqual({ ok: false, reason: "already-reverted" });

    // Archived realm cannot be reverted
    const archivedRes = await revertMapChange(
      makeDb(
        {
          id: "chg-1",
          realmId: "r-1",
          userId: "u-1",
          countryId: "c-1",
          kind: "border",
          groupId: null,
          revertedAt: null,
          createdAt: new Date(),
          features: [],
          before: {},
          after: {},
        },
        "archived"
      ),
      "chg-1",
      { userId: "u-1", isRealmEditor: true, realmId: "r-1" }
    );
    expect(archivedRes).toEqual({ ok: false, reason: "forbidden" });

    // Non-editor cannot revert another nation's edit or a countryId=null edit
    const foreignRes = await revertMapChange(
      makeDb({
        id: "chg-2",
        realmId: "r-1",
        userId: "u-1",
        countryId: "c-other",
        kind: "city",
        groupId: null,
        revertedAt: null,
        createdAt: new Date(),
        features: [],
        before: {},
        after: {},
      }),
      "chg-2",
      { userId: "u-1", isRealmEditor: false, realmId: "r-1", ownedCountryId: "c-mine" }
    );
    expect(foreignRes).toEqual({ ok: false, reason: "forbidden" });

    const nullCountryRes = await revertMapChange(
      makeDb({
        id: "chg-3",
        realmId: "r-1",
        userId: "u-1",
        countryId: null,
        kind: "shape",
        groupId: null,
        revertedAt: null,
        createdAt: new Date(),
        features: [],
        before: {},
        after: {},
      }),
      "chg-3",
      { userId: "u-1", isRealmEditor: false, realmId: "r-1", ownedCountryId: "c-mine" }
    );
    expect(nullCountryRes).toEqual({ ok: false, reason: "forbidden" });
  });

  it("reconstructSnapshotAtDate walks past reverted entries to restore historical geometry", async () => {
    const oldGeom = SQUARE;
    const newGeom = {
      type: "Polygon" as const,
      coordinates: [
        [
          [0, 0],
          [5, 0],
          [5, 5],
          [0, 5],
          [0, 0],
        ],
      ],
    };
    const db = {
      realm: { findUnique: jest.fn(async () => ({ mapVersion: 5 })) },
      mapLayer: {
        findMany: jest.fn(async () => [
          {
            id: "ml-1",
            layerType: "political",
            featureId: "solaria",
            countryId: "c-1",
            displayName: "Solaria",
            geometry: oldGeom,
            properties: {},
            areaSqKm: 10,
            centroid: [1, 1],
            boundingBox: [0, 0, 2, 2],
          },
        ]),
      },
      mapLabel: { findMany: jest.fn(async () => []) },
      subdivision: { findMany: jest.fn(async () => []) },
      city: { findMany: jest.fn(async () => []) },
      pointOfInterest: { findMany: jest.fn(async () => []) },
      peak: { findMany: jest.fn(async () => []) },
      storyPin: { findMany: jest.fn(async () => []) },
      mapChangeLog: {
        findMany: jest.fn(async () => [
          {
            id: "chg-revert",
            kind: "revert",
            revertedAt: null,
            before: {
              "MapLayer:ml-1": {
                id: "ml-1",
                layerType: "political",
                featureId: "solaria",
                countryId: "c-1",
                displayName: "Solaria",
                geometry: newGeom,
                properties: {},
              },
            },
            after: {
              "MapLayer:ml-1": {
                id: "ml-1",
                layerType: "political",
                featureId: "solaria",
                countryId: "c-1",
                displayName: "Solaria",
                geometry: oldGeom,
                properties: {},
              },
            },
          },
        ]),
      },
    } as unknown as PrismaClient;

    const recon = await reconstructSnapshotAtDate(db, "realm-1", new Date(2500));
    expect(recon.layers[0]?.geometry).toEqual(newGeom);
  });
});

describe("Audit regressions: draft preview auth & SSE presence isolation", () => {
  it("requires sign-in for draft preview links, validates tokens, and enforces realm scope", async () => {
    const db = {
      realm: {
        findUnique: jest.fn(async () => ({
          id: "src-1",
          ownerId: "clerk-founder",
          status: "active",
          officers: [],
        })),
      },
      mapDraft: {
        findUnique: jest.fn(async () => ({
          id: "d-1",
          sourceRealmId: "src-1",
          createdBy: "clerk-creator",
          status: "open",
          previewScope: "users",
          previewToken: "secret-token-xyz",
          previewUserIds: ["clerk-viewer"],
        })),
      },
      country: { findFirst: jest.fn(async () => null) },
      realmClaim: { findFirst: jest.fn(async () => null) },
    } as unknown as PrismaClient;

    // Anonymous viewer denied even with valid token
    expect(await canViewMapDraftRealm(db, "draft-1", null, "secret-token-xyz")).toBe(false);

    const signedInViewer = { id: "u-viewer", clerkUserId: "clerk-viewer", role: null };
    // Wrong / stale token denied
    expect(await canViewMapDraftRealm(db, "draft-1", signedInViewer, "old-token")).toBe(false);
    // Valid token allowed for signed-in viewer
    expect(await canViewMapDraftRealm(db, "draft-1", signedInViewer, "secret-token-xyz")).toBe(
      true
    );

    // Scope = "realm" denies non-member and allows member
    (db.mapDraft.findUnique as jest.Mock).mockResolvedValue({
      id: "d-1",
      sourceRealmId: "src-1",
      createdBy: "clerk-creator",
      status: "open",
      previewScope: "realm",
      previewToken: null,
      previewUserIds: [],
    });
    expect(await canViewMapDraftRealm(db, "draft-1", signedInViewer)).toBe(false);
    (db.country.findFirst as jest.Mock).mockResolvedValue({ id: "c-member" });
    expect(await canViewMapDraftRealm(db, "draft-1", signedInViewer)).toBe(true);
  });

  it("isolates public mapUpdateBus.subscribe from presence/notes and hashes Clerk userId", () => {
    const publicEvents: unknown[] = [];
    const presenceEvents: unknown[] = [];
    const notesEvents: unknown[] = [];

    const offPub = mapUpdateBus.subscribe((e) => publicEvents.push(e));
    const offPres = mapUpdateBus.subscribePresence((e) => presenceEvents.push(e));
    const offNotes = mapUpdateBus.subscribeNotes((e) => notesEvents.push(e));

    try {
      const snap = heartbeatEditorPresence({
        realmId: "realm-iso-1",
        userId: "user_2abcRawClerkSecretId",
        displayName: "Ada",
        countryId: "n-1",
        nationName: "Solaria",
        reshaping: true,
      });

      const hashed = opaquePresenceId("user_2abcRawClerkSecretId");
      expect(hashed).not.toContain("user_2abcRawClerkSecretId");
      expect(snap).toHaveLength(1);
      expect(snap[0]?.userId).toBe(hashed);
      expect(listRealmPresence("realm-iso-1")[0]?.userId).toBe(hashed);

      broadcastEditorPresence("realm-iso-1", snap);
      broadcastMapNotesUpdate("realm-iso-1");
      broadcastMapUpdate("border", "c-1");

      // Public subscriber ONLY saw map_data_changed (not presence or notes)
      expect(publicEvents).toHaveLength(1);
      expect(presenceEvents).toHaveLength(2); // heartbeat + explicit broadcast
      expect(notesEvents).toHaveLength(1);
    } finally {
      offPub();
      offPres();
      offNotes();
      clearAllPresenceForTests();
    }
  });
});

import { revertBlocker } from "~/server/modules/maps/map-change-log";
import { realmMapAccess } from "~/server/modules/realms/realms.map-access";
import { syncCountryGeometryFromMapLayer } from "~/lib/country-geo/sync";
import { editableMapRealmId } from "~/server/api/trpc/realm-scope";

describe("Core audit bug fixes (2026-12-03)", () => {
  it("refuses unknown realm slug with NOT_FOUND for site admins instead of falling back to Ixnay", async () => {
    const db = {
      realm: { findUnique: jest.fn(async () => null) },
    } as unknown as PrismaClient;
    await expect(
      editableMapRealmId(
        {
          db,
          user: { id: "u_admin", clerkUserId: "clerk_admin", role: { name: "admin", level: 10 } },
        },
        "typo-nonexistent-realm"
      )
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("blocks site admins from mutating archived realms and closed map_draft realms", async () => {
    const admin = { id: "u_admin", clerkUserId: "clerk_admin", role: { name: "admin", level: 10 } };
    const archivedDb = {
      realm: {
        findUnique: jest.fn(async () => ({
          id: "r_arch",
          ownerId: "u_f",
          status: "archived",
          officers: [],
        })),
      },
    } as unknown as PrismaClient;
    const archivedAccess = await realmMapAccess(archivedDb, admin, "r_arch");
    expect(archivedAccess.canEdit).toBe(false);

    const closedDraftDb = {
      realm: {
        findUnique: jest.fn(async () => ({
          id: "r_draft",
          ownerId: "u_f",
          status: MAP_DRAFT_REALM_STATUS,
          officers: [],
        })),
      },
      mapDraft: {
        findUnique: jest.fn(async () => ({ sourceRealmId: "r_live", status: "published" })),
      },
    } as unknown as PrismaClient;
    const draftAccess = await realmMapAccess(closedDraftDb, admin, "r_draft");
    expect(draftAccess.canEdit).toBe(false);
  });

  it("preserves Country.landArea in factsSource='player' and on shape deletion", async () => {
    const countryUpdate = jest.fn(async (_args: { data: Record<string, unknown> }) => ({}));
    const db = {
      country: {
        findUnique: jest.fn(async () => ({
          realmId: "r1",
          realm: { settings: { map: { factsSource: "player" } } },
        })),
        update: countryUpdate,
      },
      mapLayer: {
        findMany: jest.fn(async () => [
          { centroid: [1, 2], boundingBox: [0, 0, 2, 2], areaSqKm: 9999 },
        ]),
      },
      $queryRawUnsafe: jest.fn(async () => []),
    } as unknown as PrismaClient;
    await syncCountryGeometryFromMapLayer(db, "c1");
    expect(countryUpdate.mock.calls[0]?.[0]?.data).not.toHaveProperty("landArea");

    (db.mapLayer.findMany as jest.Mock).mockResolvedValueOnce([]);
    await syncCountryGeometryFromMapLayer(db, "c1");
    expect(countryUpdate.mock.calls[1]?.[0]?.data).not.toHaveProperty("landArea");
  });

  it("allows scoped realm editors without map_revert to undo their own realm-level edits", () => {
    const ownEntry = {
      id: "e1",
      userId: "officer_1",
      countryId: null,
      kind: "coastline",
      createdAt: new Date(),
      revertedAt: null,
      features: [],
    };
    const otherEntry = { ...ownEntry, id: "e2", userId: "officer_2" };
    const scopedOfficer = {
      userId: "officer_1",
      isRealmEditor: true,
      canRevertOthers: false,
      ownedCountryId: undefined,
    };
    expect(revertBlocker(ownEntry, scopedOfficer)).toBeNull();
    expect(revertBlocker(otherEntry, scopedOfficer)).toBe("forbidden");
  });

  it("matches custom sister-wiki realms against RealmPage instead of IxWiki wikiArticle", async () => {
    const wikiFindMany = jest.fn(async () => [{ title: "IxWikiArticle", slug: "ixwiki" }]);
    const realmPageFindMany = jest.fn(async () => [{ title: "Eurthia" }]);
    const db = {
      realm: {
        findUnique: jest.fn(async () => ({
          status: "active",
          settings: {
            wiki: {
              source: "iiwiki",
              rootCategory: "Category:Eurth",
              keyword: "Eurth",
              rosterCategory: "Category:Countries (Eurth)",
            },
          },
        })),
      },
      wikiArticle: { findMany: wikiFindMany },
      realmPage: { findMany: realmPageFindMany },
      country: {
        findMany: jest.fn(async () => [{ id: "c1", name: "Eurthia", wikiPageTitle: null }]),
      },
      city: { findMany: jest.fn(async () => []) },
      pointOfInterest: { findMany: jest.fn(async () => []) },
      namedRiver: { findMany: jest.fn(async () => []) },
      namedLake: { findMany: jest.fn(async () => []) },
    } as unknown as PrismaClient;

    const res = await autoMatchRealmWikiLinks(db, "r_eurth", { dryRun: true });
    expect(wikiFindMany).not.toHaveBeenCalled();
    expect(realmPageFindMany).toHaveBeenCalledTimes(1);
    expect(res.matched).toBe(1);
  });
});

describe("Publish and restore never overwrite an edit saved meanwhile", () => {
  it("refuses when a live layer changed after the live map was read", async () => {
    const create = jest.fn();
    const tx = {
      $executeRaw: jest.fn(async () => 0),
      mapLayer: {
        count: jest.fn(async () => 1),
        create,
        update: jest.fn(),
        findUnique: jest.fn(async () => null),
      },
      mapLabel: { count: jest.fn(async () => 0) },
      mapChangeLog: { create: jest.fn() },
    };
    const db = {
      mapLayer: { findMany: jest.fn(async () => []) },
      mapLabel: { findMany: jest.fn(async () => []) },
      $transaction: jest.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)),
    } as unknown as PrismaClient;
    const snap: RealmMapSnapshot = {
      version: 1,
      capturedAt: new Date().toISOString(),
      layers: [
        {
          layerType: "political",
          featureId: "solaria",
          countryId: null,
          displayName: "Solaria",
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 0],
              ],
            ],
          },
          properties: {},
          areaSqKm: 1,
          centroid: null,
          boundingBox: null,
          neighbors: null,
          isActive: true,
        },
      ],
      labels: [],
    };
    await expect(
      applySnapshotToRealm(db, "realm-1", snap, {
        userId: "u",
        kind: "draft-published",
        summary: "x",
        liveReadAt: new Date(0),
      })
    ).rejects.toBeInstanceOf(LiveMapChangedError);
    expect(create).not.toHaveBeenCalled();
  });
});
