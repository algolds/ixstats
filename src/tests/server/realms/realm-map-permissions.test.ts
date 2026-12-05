/** @jest-environment node */
/**
 * Realm map editing (the `map` officer power): site admins edit any map; a realm's founder and its officers
 * holding `map` edit their own realm's borders, region links and labels, never another realm's and never
 * Ixnay's.
 */
// `jest` is the injected global on purpose: @swc/jest only hoists jest.mock() on the global.
jest.mock("~/env", () => ({ env: { DATABASE_URL: "file:./test.db", NODE_ENV: "test" } }));
jest.mock("~/server/db", () => ({ db: {} }));

import { createCallerFactory } from "~/server/api/trpc";
import { geoEditorBordersRouter } from "~/server/api/routers/geo/editor/borders";
import { geoEditorQueueRouter } from "~/server/api/routers/geo/editor/queue";
import { geoEditorLinkageAssignmentRouter } from "~/server/api/routers/geo/editor/linkage/assignment";
import { geoEditorLinkageValidationRouter } from "~/server/api/routers/geo/editor/linkage/validation";
import { geoFeaturesRealmLabelsRouter } from "~/server/api/routers/geo/features/realm-labels";
import { geoFeaturesNamedFeaturesRouter } from "~/server/api/routers/geo/features/namedFeatures";
import { transportRouteMutationsRouter } from "~/server/api/routers/transport/routeMutations";
import { realmMapPipelineRouter } from "~/server/api/routers/realms/map-pipeline";
import { canEditRealmMap, canImportRealmMap } from "~/server/modules/realms/realms.access";
import { DEFAULT_REALM_ID } from "~/server/modules/realms";
import { clearTrpcMemoryCache } from "~/lib/cache/trpc-cache";
import { createMockRouterContext } from "~/tests/helpers/router-context";

const EURTH = "r_eurth";
const OTHER = "r_other";
const FOUNDER = "clerk_founder";
const MAP_OFFICER = "clerk_mapper";
const BOARD_OFFICER = "clerk_board";
const PLAYER = "clerk_player";
const ADMIN = "clerk_admin";

type ModelMock = Record<string, jest.Mock>;
type Db = Record<string, ModelMock>;

const REALMS: Record<string, { id: string; slug: string; ownerId: string; status: string }> = {
  eurth: { id: EURTH, slug: "eurth", ownerId: FOUNDER, status: "active" },
  other: { id: OTHER, slug: "other", ownerId: "clerk_someone_else", status: "active" },
  ixnay: { id: DEFAULT_REALM_ID, slug: "ixnay", ownerId: "system", status: "active" },
};
const OFFICERS: Record<string, Array<{ userId: string; powers: string[] }>> = {
  [EURTH]: [
    { userId: MAP_OFFICER, powers: ["map"] },
    { userId: BOARD_OFFICER, powers: ["board", "appearance"] },
  ],
  [OTHER]: [],
  [DEFAULT_REALM_ID]: [],
};

function modelMock(): ModelMock {
  return {
    findMany: jest.fn().mockResolvedValue([]),
    findFirst: jest.fn().mockResolvedValue(null),
    findUnique: jest.fn().mockResolvedValue(null),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn().mockResolvedValue({ id: "created" }),
    update: jest.fn().mockResolvedValue({}),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    delete: jest.fn().mockResolvedValue({}),
    deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    upsert: jest.fn().mockResolvedValue({ id: "session", sessionData: {} }),
  };
}

function realmDb(status: Record<string, string> = {}): Db {
  const models = new Map<string, ModelMock>();
  // The map version bump after a map write (invalidateRealmMap)
  const queryRaw = jest.fn().mockResolvedValue([{ mapVersion: 1 }]);
  // The nation's outline union after a merge (syncCountryGeometryFromMapLayer): no PostGIS geometry here
  const queryRawUnsafe = jest.fn().mockResolvedValue([]);
  const db = new Proxy({} as Db, {
    get: (_t, name) => {
      const key = String(name);
      if (key === "$transaction") return (fn: (tx: Db) => unknown) => fn(db);
      if (key === "$queryRaw") return queryRaw;
      if (key === "$queryRawUnsafe") return queryRawUnsafe;
      if (!models.has(key)) models.set(key, modelMock());
      return models.get(key);
    },
  });
  db.realm!.findUnique!.mockImplementation(
    async ({ where }: { where: { slug?: string; id?: string } }) => {
      const realm = where.slug
        ? REALMS[where.slug]
        : Object.values(REALMS).find((r) => r.id === where.id);
      if (!realm) return null;
      return { ...realm, status: status[realm.id] ?? realm.status, officers: OFFICERS[realm.id] };
    }
  );
  return db;
}

function ctxAs(db: Db, clerkUserId: string) {
  return createMockRouterContext({
    db,
    auth: { userId: clerkUserId },
    user: {
      id: `db_${clerkUserId}`,
      clerkUserId,
      role: clerkUserId === ADMIN ? { name: "admin", level: 10 } : { name: "member", level: 100 },
      country: null,
    },
    rateLimitIdentifier: `${clerkUserId}_${Math.random()}`,
  }) as never;
}

const borders = (db: Db, who: string) =>
  createCallerFactory(geoEditorBordersRouter)(ctxAs(db, who));
const labels = (db: Db, who: string) =>
  createCallerFactory(geoFeaturesRealmLabelsRouter)(ctxAs(db, who));

const LABEL = {
  text: "Sunless Sea",
  labelType: "sea" as const,
  coordinates: [10, 20] as [number, number],
};

beforeEach(() => clearTrpcMemoryCache());

describe("the map power", () => {
  const realm = { id: EURTH, ownerId: FOUNDER };
  const officers = OFFICERS[EURTH]!;
  const actor = (clerkUserId: string, admin = false) => ({
    id: `db_${clerkUserId}`,
    clerkUserId,
    role: admin ? { name: "admin", level: 10 } : { name: "member", level: 100 },
  });

  it("canEditRealmMap: site admins, the founder and map officers; nobody else", () => {
    expect(canEditRealmMap(actor(ADMIN, true), realm, officers)).toBe(true);
    expect(canEditRealmMap(actor(FOUNDER), realm, officers)).toBe(true);
    expect(canEditRealmMap(actor(MAP_OFFICER), realm, officers)).toBe(true);
    expect(canEditRealmMap(actor(BOARD_OFFICER), realm, officers)).toBe(false);
    expect(canEditRealmMap(actor(PLAYER), realm, officers)).toBe(false);
    expect(canEditRealmMap(null, realm, officers)).toBe(false);
  });

  it("Ixnay's map is for site admins only, whoever its realm row names", () => {
    const ixnay = { id: DEFAULT_REALM_ID, ownerId: FOUNDER };
    const grants = [{ userId: MAP_OFFICER, powers: ["map"] }];
    expect(canEditRealmMap(actor(FOUNDER), ixnay, grants)).toBe(false);
    expect(canEditRealmMap(actor(MAP_OFFICER), ixnay, grants)).toBe(false);
    expect(canEditRealmMap(actor(ADMIN, true), ixnay, grants)).toBe(true);
  });

  it("canImportRealmMap follows the same rule", () => {
    expect(canImportRealmMap(actor(MAP_OFFICER), realm, officers)).toBe(true);
    expect(canImportRealmMap(actor(BOARD_OFFICER), realm, officers)).toBe(false);
  });
});

describe("world-mode border editing is realm-scoped", () => {
  const start = (db: Db, who: string, realm: string) =>
    borders(db, who).startBorderEditSession({ featureId: "Gallambria", realm });

  function withFeature(db: Db) {
    db.mapLayer!.findFirst!.mockResolvedValue({
      id: "ml1",
      featureId: "Gallambria",
      boundingBox: null,
    });
    return db;
  }

  it.each([FOUNDER, MAP_OFFICER, ADMIN])("%s edits Eurth's borders", async (who) => {
    const db = withFeature(realmDb());
    await expect(start(db, who, "eurth")).resolves.toMatchObject({
      feature: { featureId: "Gallambria" },
    });
    expect(db.mapLayer!.findFirst!.mock.calls[0][0].where.realmId).toBe(EURTH);
  });

  it.each([BOARD_OFFICER, PLAYER])("%s cannot edit Eurth's borders", async (who) => {
    const db = withFeature(realmDb());
    await expect(start(db, who, "eurth")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.mapLayer!.findFirst).not.toHaveBeenCalled();
  });

  it("Eurth's founder and map officer cannot edit another realm's map", async () => {
    for (const who of [FOUNDER, MAP_OFFICER]) {
      const db = withFeature(realmDb());
      await expect(start(db, who, "other")).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });

  it("nor Ixnay's, even with no ?realm= (the viewer's realm defaults to Ixnay)", async () => {
    for (const who of [FOUNDER, MAP_OFFICER]) {
      const db = withFeature(realmDb());
      await expect(start(db, who, "ixnay")).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        borders(db, who).startBorderEditSession({ featureId: "Gallambria" })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });

  it("an archived realm's map is read-only to its founder", async () => {
    const db = withFeature(realmDb({ [EURTH]: "archived" }));
    await expect(start(db, FOUNDER, "eurth")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("split and merge are refused outside the editor's realm before any read", async () => {
    const db = realmDb();
    await expect(
      borders(db, MAP_OFFICER).splitCountry({
        featureId: "A",
        splitLine: [
          [0, 0],
          [1, 1],
        ],
        nameA: "A1",
        nameB: "A2",
        realm: "other",
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      borders(db, FOUNDER).mergeCountries({
        featureIds: ["A", "B"],
        newName: "AB",
        realm: "ixnay",
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.mapLayer!.findFirst).not.toHaveBeenCalled();
    expect(db.mapLayer!.findMany).not.toHaveBeenCalled();
  });
  it("an editor saves only into their own draft session", async () => {
    const db = realmDb();
    db.mapEditorSession!.updateMany!.mockResolvedValue({ count: 0 });
    await expect(
      borders(db, MAP_OFFICER).saveBorderEditDraft({
        sessionId: `${FOUNDER}_Gallambria`,
        sessionData: {},
      })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(db.mapEditorSession!.updateMany!.mock.calls[0][0].where).toEqual({
      id: `${FOUNDER}_Gallambria`,
      userId: MAP_OFFICER,
    });
  });

  describe("opening the border editor offers the editor's own newer draft", () => {
    const SAVED = new Date("2026-10-11T10:00:00Z");
    const square = {
      type: "Polygon" as const,
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
        ],
      ],
    };

    function open(
      session: { userId?: string; featureId?: string; sessionData: object },
      featureUpdatedAt: Date
    ) {
      const db = realmDb();
      db.mapLayer!.findFirst!.mockResolvedValue({
        id: "ml1",
        featureId: "Gallambria",
        boundingBox: null,
        updatedAt: featureUpdatedAt,
      });
      db.mapEditorSession!.upsert!.mockResolvedValue({
        id: "s1",
        userId: MAP_OFFICER,
        featureId: "Gallambria",
        ...session,
      });
      return borders(db, MAP_OFFICER)
        .startBorderEditSession({ featureId: "Gallambria", realm: "eurth" })
        .then((result) => ({ result, db }));
    }
    const draftData = (savedAt: Date, featureId = "Gallambria") => ({
      featureId,
      geometry: square,
      dirtyNeighbors: {},
      savedAt: savedAt.getTime(),
    });
    const hoursBefore = (date: Date, hours: number) => new Date(date.getTime() - hours * 3_600_000);

    beforeEach(() => jest.useFakeTimers({ now: new Date("2026-10-11T12:00:00Z") }));
    afterEach(() => jest.useRealTimers());

    it("returns a draft saved after the feature last changed, and never the raw session data", async () => {
      const { result } = await open({ sessionData: draftData(SAVED) }, hoursBefore(SAVED, 1));
      expect(result.draft).toEqual(draftData(SAVED));
      expect(result.session).toEqual({ id: "s1" });
    });

    it("names the realm in the session id, since feature ids repeat across realms", async () => {
      const { db } = await open({ sessionData: draftData(SAVED) }, hoursBefore(SAVED, 1));
      expect(db.mapEditorSession!.upsert!.mock.calls[0][0].where.id).toBe(
        `${MAP_OFFICER}_${EURTH}_Gallambria`
      );
    });
    it("applying an edit clears this realm's draft of the feature, not another realm's", async () => {
      const db = realmDb();
      db.mapLayer!.findFirst!.mockResolvedValue({
        id: "ml1",
        geometry: square,
        countryId: null,
        displayName: "Gallambria",
        areaSqKm: 1,
      });

      await borders(db, MAP_OFFICER).submitBorderEdit({
        featureId: "Gallambria",
        editSubtype: "vertex_edit",
        proposedGeometry: square,
        applyDirectly: true,
        realm: "eurth",
      });

      expect(db.mapEditorSession!.deleteMany!.mock.calls).toEqual([
        [{ where: { id: `${MAP_OFFICER}_${EURTH}_Gallambria` } }],
      ]);
    });
    it("offers no draft that belongs to another user", async () => {
      const { result } = await open(
        { userId: PLAYER, sessionData: draftData(SAVED) },
        hoursBefore(SAVED, 1)
      );
      expect(result.draft).toBeNull();
    });
  });

  it("a border edit filed for review records its realm", async () => {
    const db = realmDb();
    const poly = {
      type: "Polygon" as const,
      coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]],
    };
    db.mapLayer!.findFirst!.mockResolvedValue({ id: "ml1", countryId: "c1", geometry: null });
    db.mapEditRequest!.create!.mockResolvedValue({ id: "req1" });
    await borders(db, MAP_OFFICER).submitBorderEdit({
      featureId: "Gallambria",
      editSubtype: "redraw",
      proposedGeometry: poly,
      realm: "eurth",
    });
    expect(db.mapEditRequest!.create!.mock.calls[0][0].data).toMatchObject({
      realmId: EURTH,
      countryId: "c1",
      targetId: "ml1",
      proposedData: { geometry: poly },
    });
  });

  it("approving a queued border edit reshapes its own feature, or refuses without approving", async () => {
    const db = realmDb();
    const geometry = { type: "Polygon", coordinates: [] };
    db.mapEditRequest!.findUnique!.mockResolvedValue({
      id: "req1",
      status: "pending",
      editType: "border_adjust",
      operation: "update",
      countryId: "c1",
      realmId: EURTH,
      targetId: "ml1",
      proposedData: { geometry },
    });
    db.mapLayer!.findFirst!.mockResolvedValue({ id: "ml1", areaSqKm: null, realmId: EURTH });
    const queue = createCallerFactory(geoEditorQueueRouter)(ctxAs(db, ADMIN));
    await queue.approveEdit({ editId: "req1" });
    expect(db.mapLayer!.findFirst!.mock.calls[0][0].where).toEqual({
      id: "ml1",
      layerType: "political",
      isActive: true,
      realmId: EURTH,
    });
    expect(db.mapLayer!.update!.mock.calls[0][0]).toEqual({
      where: { id: "ml1" },
      data: { geometry },
    });
    expect(db.mapEditRequest!.updateMany!.mock.calls[0][0].data.status).toBe("approved");

    db.mapLayer!.findFirst!.mockResolvedValue(null);
    await expect(queue.approveEdit({ editId: "req1" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(db.mapEditRequest!.updateMany).toHaveBeenCalledTimes(1);

    // Concurrent review that loses the pending claim refuses without applying feature mutations
    db.mapLayer!.findFirst!.mockResolvedValue({ id: "ml1", areaSqKm: null, realmId: EURTH });
    db.mapEditRequest!.updateMany!.mockResolvedValueOnce({ count: 0 });
    await expect(queue.approveEdit({ editId: "req1" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(db.mapLayer!.update).toHaveBeenCalledTimes(1);
  });
});

const OSTIA = {
  id: "c1",
  name: "Ostia",
  flag: null,
  landArea: null,
  owner: { clerkUserId: "clerk_owner", forumUsername: null },
};

/** validateLinkage reads the nations once in full and once for the ids that hold geometry. */
const answerCountryReads = (db: Db, nations: unknown[], idsWithGeometry: string[]) =>
  db.country!.findMany!.mockImplementation(async (args: { select?: { id?: boolean; name?: boolean } }) =>
    args.select?.name ? nations : idsWithGeometry.map((id) => ({ id }))
  );

describe("linkage and auto-match are realm-scoped", () => {
  it("a map officer validates and auto-matches Eurth; a board officer cannot", async () => {
    const db = realmDb();
    const validation = (who: string) =>
      createCallerFactory(geoEditorLinkageValidationRouter)(ctxAs(db, who));
    await expect(
      validation(MAP_OFFICER).validateLinkage({ realm: "eurth" })
    ).resolves.toMatchObject({ totalCountries: 0 });
    await expect(
      validation(BOARD_OFFICER).repairLinkage({ action: "auto_match", realm: "eurth" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      validation(FOUNDER).repairLinkage({ action: "sync_all", realm: "ixnay" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("shows realm staff nation owners by forum name only, never their account id", async () => {
    const unlinkedNation = (db: Db) => answerCountryReads(db, [OSTIA], []);
    const validate = async (who: string) => {
      const db = realmDb();
      unlinkedNation(db);
      const result = await createCallerFactory(geoEditorLinkageValidationRouter)(
        ctxAs(db, who)
      ).validateLinkage({ realm: "eurth" });
      return result.unlinked[0]!.ownerName;
    };
    await expect(validate(MAP_OFFICER)).resolves.toBeNull();
    await expect(validate(ADMIN)).resolves.toBe("clerk_owner");
  });

  it("flags a linked nation that is missing from the geometry read", async () => {
    const db = realmDb();
    db.mapLayer!.findMany!.mockResolvedValue([
      { id: "ml1", featureId: "F", displayName: "Ostia", countryId: "c1", areaSqKm: null },
    ]);
    answerCountryReads(db, [OSTIA], []);
    const result = await createCallerFactory(geoEditorLinkageValidationRouter)(
      ctxAs(db, MAP_OFFICER)
    ).validateLinkage({ realm: "eurth" });
    expect(result.issues.map((i) => i.type)).toEqual(["missing_geometry_sync"]);
  });

  it("flags an unlinked nation that holds geometry and reports hasGeometry", async () => {
    const db = realmDb();
    answerCountryReads(db, [OSTIA], ["c1"]);
    const result = await createCallerFactory(geoEditorLinkageValidationRouter)(
      ctxAs(db, MAP_OFFICER)
    ).validateLinkage({ realm: "eurth" });
    expect(result.issues.map((i) => i.type)).toEqual(["orphan_geometry"]);
    expect(result.unlinked[0]).toMatchObject({ countryId: "c1", hasGeometry: true });
  });

  it("a map officer renames a region but not the nation linked to it", async () => {
    const db = realmDb();
    db.mapLayer!.findFirst!.mockResolvedValue({ id: "ml1", featureId: "F", countryId: "c1" });
    await createCallerFactory(geoEditorLinkageAssignmentRouter)(
      ctxAs(db, MAP_OFFICER)
    ).updateFeatureProperties({ featureId: "F", displayName: "New name", realm: "eurth" });
    expect(db.mapLayer!.update!.mock.calls[0][0].data).toEqual({ displayName: "New name" });
    expect(db.country!.update).not.toHaveBeenCalled();
  });

  it("an admin saving a region's other fields keeps the linked nation's name", async () => {
    const db = realmDb();
    db.mapLayer!.findFirst!.mockResolvedValue({
      id: "ml1",
      featureId: "F",
      countryId: "c1",
      displayName: "Region",
    });
    const caller = createCallerFactory(geoEditorLinkageAssignmentRouter)(ctxAs(db, ADMIN));
    await caller.updateFeatureProperties({
      featureId: "F",
      displayName: "Region",
      properties: { note: "x" },
      realm: "eurth",
    });
    expect(db.country!.update).not.toHaveBeenCalled();
    await caller.updateFeatureProperties({
      featureId: "F",
      displayName: "New name",
      realm: "eurth",
    });
    expect(db.country!.update!.mock.calls[0][0].data).toEqual({
      name: "New name",
      slug: "new-name",
    });
  });

  it("a founder cannot link regions of another realm", async () => {
    const db = realmDb();
    await expect(
      createCallerFactory(geoEditorLinkageAssignmentRouter)(
        ctxAs(db, FOUNDER)
      ).assignCountryGeometry({ featureId: "F", countryId: "c1", realm: "other" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.mapLayer!.update).not.toHaveBeenCalled();
  });
});

describe("nations from unlinked shapes", () => {
  const shapeDb = () => {
    const db = realmDb();
    db.mapLayer!.findFirst!.mockResolvedValue({
      id: "ml1",
      featureId: "F",
      countryId: null,
      geometry: null,
      centroid: null,
      boundingBox: null,
      areaSqKm: 1000,
    });
    db.country!.create!.mockResolvedValue({ id: "c_new", name: "Ostia" });
    return db;
  };
  const create = (db: Db, who: string, realm: string) =>
    createCallerFactory(geoEditorLinkageAssignmentRouter)(ctxAs(db, who)).createCountryFromShape({
      featureId: "F",
      name: "Ostia",
      realm,
    });

  it("the founder and a map officer create one in Eurth, linked and audited for site admins", async () => {
    for (const who of [FOUNDER, MAP_OFFICER]) {
      const db = shapeDb();
      await expect(create(db, who, "eurth")).resolves.toEqual({
        countryId: "c_new",
        name: "Ostia",
      });
      expect(db.country!.create!.mock.calls[0][0].data).toMatchObject({
        realmId: EURTH,
        slug: "ostia",
      });
      expect(db.mapLayer!.update!.mock.calls[0][0]).toEqual({
        where: { id: "ml1" },
        data: { countryId: "c_new" },
      });
      expect(db.adminAuditLog!.create!.mock.calls[0][0].data).toMatchObject({
        action: "REALM_NATION_FROM_SHAPE",
        targetId: EURTH,
        adminName: who,
      });
    }
  });

  it("nobody else, and never in Ixnay or another realm", async () => {
    for (const [who, realm] of [
      [BOARD_OFFICER, "eurth"],
      [PLAYER, "eurth"],
      [FOUNDER, "ixnay"],
      [MAP_OFFICER, "other"],
    ] as const) {
      const db = shapeDb();
      await expect(create(db, who, realm)).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(db.country!.create).not.toHaveBeenCalled();
    }
  });

  it("refuses a name the realm already has", async () => {
    const db = shapeDb();
    db.country!.findFirst!.mockResolvedValue({ id: "c_old" });
    await expect(create(db, FOUNDER, "eurth")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(db.country!.create).not.toHaveBeenCalled();
  });
});

describe("map features of a realm's unclaimed nations", () => {
  const nationDb = (nation: { realmId: string; ownerUserId: string | null }) => {
    const db = realmDb();
    db.country!.findUnique!.mockResolvedValue({ id: "c1", ...nation });
    db.peak!.findFirst!.mockResolvedValue({ id: "p1", countryId: "c1", editableByOwner: true });
    return db;
  };
  const deletePeak = (db: Db, who: string) =>
    createCallerFactory(geoFeaturesNamedFeaturesRouter)(ctxAs(db, who)).deletePeak({
      countryId: "c1",
      peakId: "p1",
    });

  it("the founder and a map officer edit them in their own realm", async () => {
    for (const who of [FOUNDER, MAP_OFFICER]) {
      const db = nationDb({ realmId: EURTH, ownerUserId: null });
      await deletePeak(db, who);
      expect(db.peak!.delete).toHaveBeenCalledWith({ where: { id: "p1" } });
    }
  });

  it("the founder and a map officer remove their transport routes; a board officer cannot", async () => {
    const deleteRoute = (db: Db, who: string) =>
      createCallerFactory(transportRouteMutationsRouter)(ctxAs(db, who)).deleteRoute({
        id: "t1",
        countryId: "c1",
      });
    for (const who of [FOUNDER, MAP_OFFICER]) {
      const db = nationDb({ realmId: EURTH, ownerUserId: null });
      db.transportRoute!.findFirst!.mockResolvedValue({ countryId: "c1" });
      await deleteRoute(db, who);
      expect(db.transportRoute!.delete).toHaveBeenCalledWith({ where: { id: "t1" } });
    }
    const db = nationDb({ realmId: EURTH, ownerUserId: null });
    db.transportRoute!.findFirst!.mockResolvedValue({ countryId: "c1" });
    await expect(deleteRoute(db, BOARD_OFFICER)).rejects.toThrow(/Country ownership required/);
    expect(db.transportRoute!.delete).not.toHaveBeenCalled();
  });

  it("not a claimed nation, another realm's, Ixnay's, or as a board officer", async () => {
    for (const [who, nation] of [
      [FOUNDER, { realmId: EURTH, ownerUserId: "db_someone" }],
      [MAP_OFFICER, { realmId: OTHER, ownerUserId: null }],
      [FOUNDER, { realmId: DEFAULT_REALM_ID, ownerUserId: null }],
      [BOARD_OFFICER, { realmId: EURTH, ownerUserId: null }],
    ] as const) {
      const db = nationDb(nation);
      await expect(deletePeak(db, who)).rejects.toThrow(/Country ownership required/);
      expect(db.peak!.delete).not.toHaveBeenCalled();
    }
  });
});

describe("realm labels", () => {
  it("the founder and a map officer label Eurth's seas and oceans", async () => {
    for (const who of [FOUNDER, MAP_OFFICER]) {
      const db = realmDb();
      await labels(db, who).createRealmLabel({ ...LABEL, realm: "eurth" });
      expect(db.mapLabel!.create!.mock.calls[0][0].data).toMatchObject({
        text: "Sunless Sea",
        labelType: "sea",
        realmId: EURTH,
        countryId: null,
        metadata: { rank: "medium" },
      });
    }
  });

  it("nobody else labels Eurth, and Eurth's staff never label Ixnay or another realm", async () => {
    const db = realmDb();
    await expect(
      labels(db, BOARD_OFFICER).createRealmLabel({ ...LABEL, realm: "eurth" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      labels(db, FOUNDER).createRealmLabel({ ...LABEL, realm: "ixnay" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      labels(db, MAP_OFFICER).createRealmLabel({ ...LABEL, realm: "other" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.mapLabel!.create).not.toHaveBeenCalled();
  });

  it("updates and deletes only the realm's own labels, never a nation's", async () => {
    const db = realmDb();
    await expect(
      labels(db, MAP_OFFICER).deleteRealmLabel({ labelId: "nation_label", realm: "eurth" })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(db.mapLabel!.findFirst!.mock.calls[0][0].where).toEqual({
      id: "nation_label",
      realmId: EURTH,
      countryId: null,
    });
    expect(db.mapLabel!.delete).not.toHaveBeenCalled();

    db.mapLabel!.findFirst!.mockResolvedValue({ id: "l1", metadata: { seedKey: "Sunless Sea" } });
    await labels(db, MAP_OFFICER).updateRealmLabel({
      labelId: "l1",
      rank: "minor",
      text: "Sunless Bay",
      realm: "eurth",
    });
    expect(db.mapLabel!.update!.mock.calls[0][0]).toEqual({
      where: { id: "l1" },
      data: { text: "Sunless Bay", metadata: { seedKey: "Sunless Sea", rank: "minor" } },
      select: expect.any(Object),
    });
  });
});

describe("the map pipeline (realms.mapPipeline) is for the realm's map editors", () => {
  const pipeline = (db: Db, who: string) =>
    createCallerFactory(realmMapPipelineRouter)(ctxAs(db, who));

  it.each([FOUNDER, MAP_OFFICER, ADMIN])("%s reads Eurth's pipeline", async (who) => {
    await expect(pipeline(realmDb(), who).get({ realm: "eurth" })).resolves.toMatchObject({
      realm: { slug: "eurth" },
      pipeline: null,
    });
  });

  it.each([BOARD_OFFICER, PLAYER])("%s may not read or run it", async (who) => {
    const caller = pipeline(realmDb(), who);
    await expect(caller.get({ realm: "eurth" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller.start({ realm: "eurth", steps: ["repair"], dryRun: true })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("Ixnay's pipeline is for site admins only; an archived realm's is read-only", async () => {
    await expect(pipeline(realmDb(), FOUNDER).get({ realm: "ixnay" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      pipeline(realmDb({ [EURTH]: "archived" }), FOUNDER).loadPreset({
        realm: "eurth",
        presetId: "eurth-map",
      })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
