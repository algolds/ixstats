/** @jest-environment node */
jest.mock("~/lib/country-geo", () => ({
  syncCountryGeometryFromMapLayer: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("~/server/shared/map-invalidation", () => ({
  invalidateRealmMap: jest.fn().mockResolvedValue(1),
}));
const mockQueueTerrainRebuild = jest.fn().mockResolvedValue({ queued: true, jobId: "job_1" });
jest.mock("~/server/modules/maps/map-building", () => ({
  queueTerrainRebuild: (...args: unknown[]) => mockQueueTerrainRebuild(...args),
}));

const mockSyncMeasuredFacts = jest.fn().mockResolvedValue({ applied: true, facts: null });
jest.mock("~/server/modules/maps/measured-facts", () => ({
  syncMeasuredFactsToCountry: (...args: unknown[]) => mockSyncMeasuredFacts(...args),
}));

import type { PrismaClient } from "@prisma/client";
import { MAP_DRAFT_REALM_STATUS } from "~/lib/realms/realm-ids";
import { canViewMapDraftRealm } from "~/server/modules/realms/realms.context";
import { realmMapAccess } from "~/server/modules/realms/realms.map-access";
import {
  MAX_CHECKPOINTS_PER_REALM,
  compareWithDate,
  createCheckpoint,
  restoreCheckpoint,
} from "~/server/modules/maps/map-checkpoints";
import {
  createDraft,
  discardDraft,
  listDrafts,
  previewDraftMerge,
  publishDraft,
  updateDraftPreview,
} from "~/server/modules/maps/map-drafts";
import {
  applySnapshotToRealm,
  cloneSnapshotToRealm,
  type RealmMapSnapshot,
} from "~/server/modules/maps/map-snapshot";
import { LONG_TX, revertMapChange } from "~/server/modules/maps/map-change-log";

const POLY_A = {
  type: "Polygon",
  coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
};
const POLY_B = {
  type: "Polygon",
  coordinates: [[[2, 0], [3, 0], [3, 1], [2, 1], [2, 0]]],
};

/** Lightweight in-memory Prisma fake covering realms, mapLayers, mapLabels, mapCheckpoints, mapDrafts & mapChangeLog. */
function makeFakeDb() {
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}_${++seq}`;

  const realms = new Map<string, Record<string, unknown>>([
    [
      "r_live",
      {
        id: "r_live",
        slug: "ostrava",
        name: "Ostrava",
        ownerId: "clerk_founder",
        status: "active",
        visibility: "public",
        settings: null,
        officers: [{ userId: "clerk_officer", powers: ["map"] }],
      },
    ],
  ]);

  const mapLayers = new Map<string, Record<string, unknown>>([
    [
      "ml_1",
      {
        id: "ml_1",
        realmId: "r_live",
        layerType: "political",
        featureId: "caphiria",
        geometry: POLY_A,
        properties: { fill: "#336699" },
        countryId: "c_1",
        displayName: "Caphiria",
        areaSqKm: 1000,
        centroid: [0.5, 0.5],
        boundingBox: [0, 0, 1, 1],
        neighbors: [],
        isActive: true,
      },
    ],
  ]);

  const mapLabels = new Map<string, Record<string, unknown>>();
  const mapCheckpoints = new Map<string, Record<string, unknown>>();
  const mapDrafts = new Map<string, Record<string, unknown>>();
  const mapChangeLogs: Array<Record<string, unknown>> = [];
  const namedRivers = new Map<string, Record<string, unknown>>();
  const namedLakes = new Map<string, Record<string, unknown>>();
  const transportRoutes = new Map<string, Record<string, unknown>>();
  const subdivisions = new Map<string, Record<string, unknown>>();
  const countries = new Map<string, Record<string, unknown>>([
    ["c_1", { id: "c_1", realmId: "r_live", name: "Caphiria" }],
    ["c_2", { id: "c_2", realmId: "r_live", name: "Urcea" }],
  ]);

  const matches = (row: Record<string, unknown>, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (v === undefined) return true;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const cond = v as Record<string, unknown>;
        if ("in" in cond) return (cond.in as unknown[]).includes(row[k]);
        if ("notIn" in cond) return !(cond.notIn as unknown[]).includes(row[k]);
        if ("gt" in cond) return (row[k] as Date) > (cond.gt as Date);
        if ("lt" in cond) return (row[k] as Date) < (cond.lt as Date);
        if (v instanceof Date) return (row[k] as Date | undefined)?.getTime() === v.getTime();
      }
      return row[k] === v;
    });

  const db: Record<string, unknown> = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
    realm: {
      findUnique: async ({ where }: { where: Record<string, unknown> }) =>
        [...realms.values()].find((r) => matches(r, where)) ?? null,
      findMany: async ({ where }: { where?: Record<string, unknown> }) =>
        [...realms.values()].filter((r) => matches(r, where)),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = nextId("r_draft");
        const row = { id, officers: [], ...data };
        realms.set(id, row);
        return row;
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        let count = 0;
        for (const [id, r] of realms) {
          if (matches(r, where)) {
            realms.delete(id);
            count++;
          }
        }
        return { count };
      },
    },
    mapLayer: {
      count: async ({ where }: { where?: Record<string, unknown> }) =>
        [...mapLayers.values()].filter((r) => matches(r, where)).length,
      findMany: async ({ where }: { where?: Record<string, unknown> }) =>
        [...mapLayers.values()].filter((r) => matches(r, where)),
      findUnique: async ({ where }: { where: { id: string } }) => mapLayers.get(where.id) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = nextId("ml");
        const row = { id, isActive: true, ...data };
        mapLayers.set(id, row);
        return row;
      },
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        for (const item of data) {
          const id = nextId("ml");
          mapLayers.set(id, { id, isActive: true, ...item });
        }
        return { count: data.length };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const cur = mapLayers.get(where.id)!;
        const next = { ...cur, ...data };
        mapLayers.set(where.id, next);
        return next;
      },
      upsert: async ({ where, update }: { where: { id: string }; update: Record<string, unknown> }) => {
        mapLayers.set(where.id, { ...update });
        return update;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const cur = mapLayers.get(where.id);
        mapLayers.delete(where.id);
        return cur;
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        let count = 0;
        for (const [id, r] of mapLayers) {
          if (matches(r, where)) {
            mapLayers.delete(id);
            count++;
          }
        }
        return { count };
      },
    },
    mapLabel: {
      count: async ({ where }: { where?: Record<string, unknown> }) =>
        [...mapLabels.values()].filter((r) => matches(r, where)).length,
      findMany: async ({ where }: { where?: Record<string, unknown> }) =>
        [...mapLabels.values()].filter((r) => matches(r, where)),
      findUnique: async ({ where }: { where: { id: string } }) => mapLabels.get(where.id) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = nextId("lb");
        const row = { id, ...data };
        mapLabels.set(id, row);
        return row;
      },
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        for (const item of data) {
          const id = nextId("lb");
          mapLabels.set(id, { id, ...item });
        }
        return { count: data.length };
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        let count = 0;
        for (const [id, r] of mapLabels) {
          if (matches(r, where)) {
            mapLabels.delete(id);
            count++;
          }
        }
        return { count };
      },
    },
    mapCheckpoint: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = nextId("cp");
        const row = { id, createdAt: new Date(Date.now() + seq * 1000), ...data };
        mapCheckpoints.set(id, row);
        return row;
      },
      findMany: async ({ where, skip = 0 }: { where?: Record<string, unknown>; skip?: number }) => {
        const list = [...mapCheckpoints.values()]
          .filter((r) => matches(r, where))
          .sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime());
        return list.slice(skip);
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        [...mapCheckpoints.values()].find((r) => matches(r, where)) ?? null,
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        let count = 0;
        for (const [id, r] of mapCheckpoints) {
          if (matches(r, where)) {
            mapCheckpoints.delete(id);
            count++;
          }
        }
        return { count };
      },
    },
    mapDraft: {
      count: async ({ where }: { where?: Record<string, unknown> }) =>
        [...mapDrafts.values()].filter((r) => matches(r, where)).length,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = nextId("dr");
        const now = new Date();
        const row = { id, previewToken: null, previewUserIds: [], createdAt: now, updatedAt: now, ...data };
        mapDrafts.set(id, row);
        return row;
      },
      findUnique: async ({ where }: { where: Record<string, unknown> }) =>
        [...mapDrafts.values()].find((r) => matches(r, where)) ?? null,
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        [...mapDrafts.values()].find((r) => matches(r, where)) ?? null,
      findMany: async ({ where }: { where?: Record<string, unknown> }) =>
        [...mapDrafts.values()].filter((r) => matches(r, where)),
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hits = [...mapDrafts.values()].filter((r) => matches(r, where));
        for (const r of hits) mapDrafts.set(r.id as string, { ...r, updatedAt: new Date(), ...data });
        return { count: hits.length };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const cur = mapDrafts.get(where.id)!;
        const next = { ...cur, ...data, updatedAt: new Date() };
        mapDrafts.set(where.id, next);
        return next;
      },
    },
    mapChangeLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = nextId("log");
        const row = { id, createdAt: new Date(), revertedAt: null, ...data };
        mapChangeLogs.push(row);
        return row;
      },
      findMany: async ({ where }: { where?: Record<string, unknown> }) =>
        mapChangeLogs.filter((r) => matches(r, where)).reverse(),
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        mapChangeLogs.find((r) => matches(r, where)) ?? null,
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hits = mapChangeLogs.filter((r) => matches(r, where));
        for (const r of hits) Object.assign(r, data);
        return { count: hits.length };
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        let count = 0;
        for (let i = mapChangeLogs.length - 1; i >= 0; i--) {
          if (matches(mapChangeLogs[i]!, where)) {
            mapChangeLogs.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },
    subdivision: {
      findMany: async ({ where }: { where?: Record<string, unknown> }) =>
        [...subdivisions.values()].filter((r) => matches(r, where)),
      findUnique: async ({ where }: { where: { id: string } }) => subdivisions.get(where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const next = { ...subdivisions.get(where.id)!, ...data };
        subdivisions.set(where.id, next);
        return next;
      },
      upsert: async ({ where, update }: { where: { id: string }; update: Record<string, unknown> }) => {
        subdivisions.set(where.id, { ...update });
        return update;
      },
    },
    country: {
      findFirst: async () => null,
      findUnique: async ({ where }: { where: { id: string } }) => countries.get(where.id) ?? null,
      findMany: async ({ where }: { where?: Record<string, unknown> }) =>
        [...countries.values()].filter((r) => matches(r, where)),
    },
    mapImportJob: {
      findFirst: async () => null,
    },
    // Draft-realm tables
    mapEditRequest: { deleteMany: async () => ({ count: 0 }) },
    sharedVertex: { deleteMany: async () => ({ count: 0 }) },
    namedRiver: {
      count: async ({ where }: { where?: Record<string, unknown> }) =>
        [...namedRivers.values()].filter((r) => matches(r, where)).length,
      findMany: async ({ where }: { where?: Record<string, unknown> }) =>
        [...namedRivers.values()].filter((r) => matches(r, where)),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = (data.id as string | undefined) ?? nextId("riv");
        const row = { id, ...data };
        namedRivers.set(id, row);
        return row;
      },
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        for (const item of data) {
          const id = (item.id as string | undefined) ?? nextId("riv");
          namedRivers.set(id, { id, ...item });
        }
        return { count: data.length };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const cur = namedRivers.get(where.id)!;
        const next = { ...cur, ...data };
        namedRivers.set(where.id, next);
        return next;
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        let count = 0;
        for (const [id, r] of namedRivers) {
          if (matches(r, where)) {
            namedRivers.delete(id);
            count++;
          }
        }
        return { count };
      },
    },
    namedLake: {
      count: async ({ where }: { where?: Record<string, unknown> }) =>
        [...namedLakes.values()].filter((r) => matches(r, where)).length,
      findMany: async ({ where }: { where?: Record<string, unknown> }) =>
        [...namedLakes.values()].filter((r) => matches(r, where)),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = (data.id as string | undefined) ?? nextId("lak");
        const row = { id, ...data };
        namedLakes.set(id, row);
        return row;
      },
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        for (const item of data) {
          const id = (item.id as string | undefined) ?? nextId("lak");
          namedLakes.set(id, { id, ...item });
        }
        return { count: data.length };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const cur = namedLakes.get(where.id)!;
        const next = { ...cur, ...data };
        namedLakes.set(where.id, next);
        return next;
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        let count = 0;
        for (const [id, r] of namedLakes) {
          if (matches(r, where)) {
            namedLakes.delete(id);
            count++;
          }
        }
        return { count };
      },
    },
    transportRoute: {
      count: async ({ where }: { where?: Record<string, unknown> }) =>
        [...transportRoutes.values()].filter((r) => matches(r, where)).length,
      findMany: async ({ where }: { where?: Record<string, unknown> }) =>
        [...transportRoutes.values()].filter((r) => matches(r, where)),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = (data.id as string | undefined) ?? nextId("rt");
        const row = { id, ...data };
        transportRoutes.set(id, row);
        return row;
      },
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        for (const item of data) {
          const id = (item.id as string | undefined) ?? nextId("rt");
          transportRoutes.set(id, { id, ...item });
        }
        return { count: data.length };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const cur = transportRoutes.get(where.id)!;
        const next = { ...cur, ...data };
        transportRoutes.set(where.id, next);
        return next;
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        let count = 0;
        for (const [id, r] of transportRoutes) {
          if (matches(r, where)) {
            transportRoutes.delete(id);
            count++;
          }
        }
        return { count };
      },
    },
  };

  return {
    db: db as unknown as PrismaClient,
    realms,
    mapLayers,
    mapCheckpoints,
    mapDrafts,
    mapChangeLogs,
    namedRivers,
    namedLakes,
    transportRoutes,
    countries,
    subdivisions,
  };
}

describe("Checkpoints & compare-over-time", () => {
  it("caps checkpoints at 10 per realm, dropping the oldest, and restores as one History entry", async () => {
    const { db, mapLayers, mapCheckpoints, mapChangeLogs } = makeFakeDb();

    for (let i = 1; i <= 12; i++) {
      await createCheckpoint(db, "r_live", "clerk_founder", `CP ${i}`);
    }
    expect(mapCheckpoints.size).toBe(MAX_CHECKPOINTS_PER_REALM);
    const names = [...mapCheckpoints.values()].map((c) => c.name);
    expect(names).not.toContain("CP 1");
    expect(names).not.toContain("CP 2");
    expect(names).toContain("CP 12");

    // Modify live layer, then restore CP 12
    const cp12 = [...mapCheckpoints.values()].find((c) => c.name === "CP 12")!;
    mapLayers.get("ml_1")!.areaSqKm = 2500;
    const restored = await restoreCheckpoint(db, "r_live", cp12.id as string, "clerk_founder");

    expect(restored).toMatchObject({ name: "CP 12", touchedCount: 1 });
    expect(mapLayers.get("ml_1")!.areaSqKm).toBe(1000);
    expect(mapChangeLogs).toHaveLength(1);
    expect(mapChangeLogs[0]).toMatchObject({
      realmId: "r_live",
      kind: "checkpoint-restored",
      summary: 'Restored checkpoint "CP 12"',
    });
  });

  it("reconstructs borders as of a past date from MapChangeLog entries", async () => {
    const { db, mapLayers, mapChangeLogs } = makeFakeDb();
    const yesterday = new Date("2026-12-01T00:00:00.000Z");
    const beforeRow = { ...mapLayers.get("ml_1")! };
    mapLayers.get("ml_1")!.areaSqKm = 1800;
    mapLayers.get("ml_1")!.geometry = POLY_B;
    mapChangeLogs.push({
      id: "log_1",
      realmId: "r_live",
      kind: "shape",
      revertedAt: null,
      createdAt: new Date("2026-12-02T12:00:00.000Z"),
      before: { "MapLayer:ml_1": beforeRow },
    });

    const result = await compareWithDate(db, "r_live", yesterday);
    expect(result.diff.counts).toEqual({ added: 0, removed: 0, changed: 1 });
    expect(result.diff.items[0]?.areaDeltaSqKm).toBe(800);
    expect(result.diff.overlayGeoJSON.features[0]?.geometry).toEqual(POLY_A);
  });
});

describe("Drafts lifecycle, privacy, preview links, and three-way publish", () => {
  it("creates a hidden map_draft copy, restricts access to editors or approved previewers, and publishes as one History entry", async () => {
    const { db, realms, mapLayers, mapChangeLogs } = makeFakeDb();

    const draft = await createDraft(db, "r_live", "clerk_founder", "New Continent");
    const draftRealm = realms.get(draft.draftRealmId)!;
    expect(draftRealm.status).toBe(MAP_DRAFT_REALM_STATUS);

    // Cannot create a draft of a draft
    await expect(createDraft(db, draft.draftRealmId, "clerk_founder", "Nested")).rejects.toThrow();

    // Access rules: officer with Map power can edit; stranger cannot view or edit
    const officer = { id: "u_off", clerkUserId: "clerk_officer", role: { name: "user", level: 100 } };
    const player = { id: "u_pl", clerkUserId: "clerk_player", role: { name: "user", level: 100 } };

    expect((await realmMapAccess(db, officer, draft.draftRealmId)).canEdit).toBe(true);
    expect((await realmMapAccess(db, player, draft.draftRealmId)).canEdit).toBe(false);
    expect(await canViewMapDraftRealm(db, draft.draftRealmId, officer)).toBe(true);
    expect(await canViewMapDraftRealm(db, draft.draftRealmId, player)).toBe(false);

    // Enable preview for chosen player -> player can view read-only, still cannot edit
    const shared = await updateDraftPreview(db, draft.id, "r_live", {
      scope: "users",
      userIds: ["clerk_player"],
    });
    expect(shared?.previewToken).toBeTruthy();
    expect(shared?.previewPath).toContain("preview=");
    expect(await canViewMapDraftRealm(db, draft.draftRealmId, player, shared?.previewToken)).toBe(true);
    expect((await realmMapAccess(db, player, draft.draftRealmId)).canEdit).toBe(false);

    // Edit the draft's copy of Caphiria, and also edit live differently to test conflict resolution
    const draftLayer = [...mapLayers.values()].find((l) => l.realmId === draft.draftRealmId)!;
    draftLayer.areaSqKm = 1500;
    draftLayer.geometry = POLY_B;
    mapLayers.get("ml_1")!.areaSqKm = 1200;

    const preview = await previewDraftMerge(db, draft.id, "r_live");
    expect(preview?.plan.conflicts).toHaveLength(1);
    expect(preview?.plan.conflicts[0]?.key).toBe("layer:political:caphiria");

    // Publish choosing draft version
    const published = await publishDraft(db, draft.id, "r_live", "clerk_founder", {
      "layer:political:caphiria": "draft",
    });
    expect(published).toMatchObject({ name: "New Continent", touchedCount: 1 });
    expect(mapLayers.get("ml_1")!.areaSqKm).toBe(1500);
    expect(mapChangeLogs).toHaveLength(1);
    expect(mapChangeLogs[0]?.kind).toBe("draft-published");
    // Temporary draft realm was cleaned up
    expect(realms.has(draft.draftRealmId)).toBe(false);
  });

  it("discards a draft cleanly without touching the live realm", async () => {
    const { db, realms, mapLayers } = makeFakeDb();
    const draft = await createDraft(db, "r_live", "clerk_founder", "Experiment");
    expect(realms.has(draft.draftRealmId)).toBe(true);

    const ok = await discardDraft(db, draft.id, "r_live");
    expect(ok).toBe(true);
    expect(realms.has(draft.draftRealmId)).toBe(false);
    expect(mapLayers.get("ml_1")?.areaSqKm).toBe(1000);
  });

  it("preserves realm rivers, lakes, and routes created in a draft across publishDraft and queues terrain rebuild for landmass edits", async () => {
    mockQueueTerrainRebuild.mockClear();
    const { db, mapLayers, namedRivers, namedLakes, transportRoutes } = makeFakeDb();
    const draft = await createDraft(db, "r_live", "clerk_founder", "Water & Terrain");

    // Create a realm river, lake, route, and background landmass inside the draft realm
    namedRivers.set("riv_draft_new", {
      id: "riv_draft_new",
      realmId: draft.draftRealmId,
      countryId: null,
      name: "Blue Nile",
      geometry: { type: "LineString", coordinates: [[0, 0], [4, 4]] },
      lengthKm: 420,
      wikiPageTitle: null,
      wikiSource: null,
      editableByOwner: true,
      status: "approved",
      submittedBy: "clerk_founder",
    });
    namedLakes.set("lak_draft_new", {
      id: "lak_draft_new",
      realmId: draft.draftRealmId,
      countryId: null,
      name: "Silver Mere",
      geometry: POLY_B,
      areaSqKm: 80,
      maxDepthM: 30,
      wikiPageTitle: null,
      wikiSource: null,
      editableByOwner: true,
      status: "approved",
      submittedBy: "clerk_founder",
    });
    transportRoutes.set("rt_draft_new", {
      id: "rt_draft_new",
      realmId: draft.draftRealmId,
      countryId: null,
      routeType: "rail",
      name: "Grand Express",
      geometry: { type: "LineString", coordinates: [[0, 1], [5, 1]] },
      stops: null,
      properties: null,
      isInternational: true,
      status: "operational",
      builtYear: 2020,
      capacity: null,
      costBillion: null,
      terrainDifficulty: null,
      lengthKm: 300,
      speedKmh: 200,
    });
    mapLayers.set("ml_draft_land", {
      id: "ml_draft_land",
      realmId: draft.draftRealmId,
      layerType: "background",
      featureId: "continent_new",
      geometry: POLY_B,
      properties: {},
      countryId: null,
      displayName: "New Continent",
      areaSqKm: 5000,
      centroid: [2.5, 0.5],
      boundingBox: [2, 0, 3, 1],
      neighbors: [],
      isActive: true,
    });

    const published = await publishDraft(db, draft.id, "r_live", "clerk_founder", {});
    expect(published?.touchedCount).toBe(4);
    expect([...namedRivers.values()].some((r) => r.realmId === "r_live" && r.name === "Blue Nile")).toBe(
      true
    );
    expect([...namedLakes.values()].some((l) => l.realmId === "r_live" && l.name === "Silver Mere")).toBe(
      true
    );
    expect(
      [...transportRoutes.values()].some((rt) => rt.realmId === "r_live" && rt.name === "Grand Express")
    ).toBe(true);
    expect(mockQueueTerrainRebuild).toHaveBeenCalledWith(db, "r_live", "clerk_founder");
  });

  it("nulls stale deleted Country FK references on snapshot restore instead of failing with P2003", async () => {
    const { db, mapLayers, countries } = makeFakeDb();
    // Simulate a country that existed when the checkpoint was saved, then was deleted.
    countries.delete("c_deleted");
    const snapshot: RealmMapSnapshot = {
      version: 1,
      capturedAt: new Date().toISOString(),
      layers: [
        {
          layerType: "political",
          featureId: "ghost_nation",
          geometry: POLY_B,
          properties: { fill: "#999999" },
          countryId: "c_deleted",
          displayName: "Ghost Nation",
          areaSqKm: 500,
          centroid: [2.5, 0.5],
          boundingBox: [2, 0, 3, 1],
          neighbors: [],
          isActive: true,
        },
      ],
      labels: [],
      realmRivers: [],
      realmLakes: [],
      realmRoutes: [],
    };

    await applySnapshotToRealm(db, "r_live", snapshot, {
      userId: "clerk_founder",
      kind: "checkpoint-restored",
      summary: "Restore old checkpoint",
    });

    const restored = [...mapLayers.values()].find((l) => l.featureId === "ghost_nation");
    expect(restored).toBeDefined();
    expect(restored?.countryId).toBeNull();
  });

  it("chunks cloneSnapshotToRealm createMany calls into batches of at most 500 rows", async () => {
    const layerCreateMany = jest.fn(async ({ data }: { data: unknown[] }) => ({
      count: data.length,
    }));
    const fakeTx = {
      mapLayer: { createMany: layerCreateMany },
      mapLabel: { createMany: jest.fn(async () => ({ count: 0 })) },
      namedRiver: { createMany: jest.fn(async () => ({ count: 0 })) },
      namedLake: { createMany: jest.fn(async () => ({ count: 0 })) },
      transportRoute: { createMany: jest.fn(async () => ({ count: 0 })) },
    } as unknown as PrismaClient;

    const layers = Array.from({ length: 1200 }, (_, i) => ({
      layerType: "political",
      featureId: `nation_${i}`,
      geometry: POLY_A,
      properties: {},
      countryId: null,
      displayName: `Nation ${i}`,
      areaSqKm: 100,
      centroid: [0.5, 0.5],
      boundingBox: [0, 0, 1, 1],
      neighbors: [],
      isActive: true,
    }));

    await cloneSnapshotToRealm(
      fakeTx,
      "r_draft_bulk",
      { version: 1, capturedAt: new Date().toISOString(), layers, labels: [] },
      "clerk_founder"
    );

    expect(layerCreateMany).toHaveBeenCalledTimes(3);
    expect(layerCreateMany.mock.calls.map((c) => c[0]!.data.length)).toEqual([500, 500, 200]);
  });
});

const rect = (x0: number, x1: number) => ({
  type: "Polygon",
  coordinates: [[[x0, 0], [x1, 0], [x1, 1], [x0, 1], [x0, 0]]],
});

const shapeRow = (id: string, featureId: string, countryId: string | null, geometry: object) => ({
  id,
  realmId: "r_live",
  layerType: "political",
  featureId,
  geometry,
  properties: {},
  countryId,
  displayName: featureId,
  areaSqKm: 100,
  centroid: null,
  boundingBox: null,
  neighbors: null,
  isActive: true,
});

describe("nation links made after a checkpoint or draft began", () => {
  const save = async (fake: ReturnType<typeof makeFakeDb>) =>
    (await createCheckpoint(fake.db, "r_live", "clerk_founder", "CP")).checkpoint.id;

  it("restores the shape but keeps a nation linked to it since the checkpoint", async () => {
    const fake = makeFakeDb();
    fake.mapLayers.set("ml_free", shapeRow("ml_free", "free_land", null, POLY_B));
    const cp = await save(fake);
    Object.assign(fake.mapLayers.get("ml_free")!, { countryId: "c_2", geometry: rect(2, 5) });

    await restoreCheckpoint(fake.db, "r_live", cp, "clerk_founder");

    expect(fake.mapLayers.get("ml_free")).toMatchObject({ countryId: "c_2", geometry: POLY_B });
  });

  it("keeps a shape drawn since for an existing nation, and still removes an unlinked one", async () => {
    const fake = makeFakeDb();
    const cp = await save(fake);
    fake.mapLayers.set("ml_urcea", shapeRow("ml_urcea", "urcea", "c_2", POLY_B));
    fake.mapLayers.set("ml_stray", shapeRow("ml_stray", "stray", null, rect(5, 6)));
    fake.mapLayers.set("ml_gone", shapeRow("ml_gone", "gone", "c_deleted", rect(7, 8)));

    await restoreCheckpoint(fake.db, "r_live", cp, "clerk_founder");

    expect(fake.mapLayers.get("ml_urcea")).toMatchObject({ countryId: "c_2", isActive: true });
    expect(fake.mapLayers.has("ml_stray")).toBe(false);
    expect(fake.mapLayers.has("ml_gone")).toBe(false);
  });

  it("does not give a nation its old shape back as well when it moved to another shape since", async () => {
    const fake = makeFakeDb();
    const cp = await save(fake);
    fake.mapLayers.get("ml_1")!.countryId = null;
    fake.mapLayers.set("ml_new", shapeRow("ml_new", "new_home", "c_1", POLY_B));

    await restoreCheckpoint(fake.db, "r_live", cp, "clerk_founder");

    expect(fake.mapLayers.get("ml_new")).toMatchObject({ countryId: "c_1" });
    expect(fake.mapLayers.get("ml_1")).toMatchObject({ countryId: null });
  });

  it("publishes a draft's shape without overwriting a newer live link, but honours the draft's own unlink", async () => {
    const fake = makeFakeDb();
    fake.mapLayers.set("ml_free", shapeRow("ml_free", "free_land", null, POLY_B));
    const draft = await createDraft(fake.db, "r_live", "clerk_founder", "Shapes");
    const inDraft = (featureId: string) =>
      [...fake.mapLayers.values()].find((l) => l.realmId === draft.draftRealmId && l.featureId === featureId)!;
    inDraft("free_land").geometry = rect(2, 5);
    inDraft("caphiria").countryId = null;
    fake.mapLayers.get("ml_free")!.countryId = "c_2";

    await publishDraft(fake.db, draft.id, "r_live", "clerk_founder", { "layer:political:free_land": "draft" });

    expect(fake.mapLayers.get("ml_free")).toMatchObject({ countryId: "c_2", geometry: rect(2, 5) });
    expect(fake.mapLayers.get("ml_1")).toMatchObject({ countryId: null });
  });

  it("still deletes a shape the draft deleted on purpose", async () => {
    const fake = makeFakeDb();
    const draft = await createDraft(fake.db, "r_live", "clerk_founder", "Cleanup");
    const copy = [...fake.mapLayers.values()].find((l) => l.realmId === draft.draftRealmId)!;
    fake.mapLayers.delete(copy.id as string);

    await publishDraft(fake.db, draft.id, "r_live", "clerk_founder", {});

    expect(fake.mapLayers.has("ml_1")).toBe(false);
  });
});

describe("undoing a restore", () => {
  it("brings back the regions the restored outline clipped, and measures the nation again", async () => {
    const fake = makeFakeDb();
    const { checkpoint } = await createCheckpoint(fake.db, "r_live", "clerk_founder", "Small");
    // Since the checkpoint the nation grew east and a region was drawn on the new ground
    fake.mapLayers.get("ml_1")!.geometry = rect(0, 2);
    const region = { id: "s_east", countryId: "c_1", status: "approved", name: "East", areaSqKm: 9, geometry: rect(0.5, 2) };
    fake.subdivisions.set("s_east", region);

    const restored = await restoreCheckpoint(fake.db, "r_live", checkpoint.id, "clerk_founder");
    expect(fake.subdivisions.get("s_east")!.geometry).not.toEqual(region.geometry);
    expect(fake.mapChangeLogs[0]!.features).toContainEqual({ table: "Subdivision", id: "s_east" });

    mockSyncMeasuredFacts.mockClear();
    const undone = await revertMapChange(fake.db, restored!.changeId!, {
      userId: "clerk_founder",
      isRealmEditor: true,
      realmId: "r_live",
    });
    expect(undone.ok).toBe(true);
    expect(fake.mapLayers.get("ml_1")!.geometry).toEqual(rect(0, 2));
    expect(fake.subdivisions.get("s_east")).toEqual(region);
    expect(mockSyncMeasuredFacts).toHaveBeenCalledWith(fake.db, "c_1");
  });

  it("stops the restore, writing nothing, when a region it would clip was edited meanwhile", async () => {
    const fake = makeFakeDb();
    const { checkpoint } = await createCheckpoint(fake.db, "r_live", "clerk_founder", "Small");
    fake.mapLayers.get("ml_1")!.geometry = rect(0, 2);
    fake.subdivisions.set("s_east", { id: "s_east", countryId: "c_1", status: "approved", geometry: rect(0.5, 2) });
    const inner = fake.db as unknown as { $transaction: (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown> };
    const run = inner.$transaction;
    inner.$transaction = async (fn) => {
      fake.subdivisions.get("s_east")!.updatedAt = new Date(Date.now() + 1000);
      return run(fn);
    };

    await expect(restoreCheckpoint(fake.db, "r_live", checkpoint.id, "clerk_founder")).rejects.toThrow(/live map changed/);
    expect(fake.mapLayers.get("ml_1")!.geometry).toEqual(rect(0, 2));
    expect(fake.subdivisions.get("s_east")!.geometry).toEqual(rect(0.5, 2));
  });
});

describe("a publish that died half way", () => {
  const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
  async function stuckDraft(claimedMinutesAgo: number) {
    const fake = makeFakeDb();
    const draft = await createDraft(fake.db, "r_live", "clerk_founder", "Stuck");
    Object.assign(fake.mapDrafts.get(draft.id)!, {
      status: "publishing",
      updatedAt: minutesAgo(claimedMinutesAgo),
    });
    return { ...fake, draft };
  }

  it("lists the draft again and lets it be published", async () => {
    const { db, draft, mapDrafts } = await stuckDraft(20);
    expect((await listDrafts(db, "r_live")).map((d) => d.id)).toEqual([draft.id]);
    Object.assign(mapDrafts.get(draft.id)!, { status: "publishing", updatedAt: minutesAgo(20) });
    expect(await publishDraft(db, draft.id, "r_live", "clerk_founder", {})).toMatchObject({ name: "Stuck" });
    expect(mapDrafts.get(draft.id)!.status).toBe("published");
  });

  it("lets it be discarded", async () => {
    const { db, draft } = await stuckDraft(20);
    expect(await discardDraft(db, draft.id, "r_live")).toBe(true);
  });

  it("leaves a publish that is still running alone", async () => {
    const { db, draft } = await stuckDraft(1);
    expect(await listDrafts(db, "r_live")).toEqual([]);
    expect(await publishDraft(db, draft.id, "r_live", "clerk_founder", {})).toBeNull();
    expect(await discardDraft(db, draft.id, "r_live")).toBe(false);
  });

  it("does not let the slow first publish finish after its claim was taken over", async () => {
    const fake = makeFakeDb();
    const draft = await createDraft(fake.db, "r_live", "clerk_founder", "Raced");
    const inner = fake.db as unknown as { $transaction: (fn: (tx: unknown) => Promise<unknown>) => Promise<unknown> };
    const run = inner.$transaction;
    inner.$transaction = async (fn) => {
      inner.$transaction = run;
      Object.assign(fake.mapDrafts.get(draft.id)!, { updatedAt: minutesAgo(-1) }); // another publish claimed it
      return run(fn);
    };
    await expect(publishDraft(fake.db, draft.id, "r_live", "clerk_founder", {})).rejects.toThrow(/taken over/);
    expect(fake.mapDrafts.get(draft.id)!.status).toBe("publishing");
  });
});

it("refuses an officer's checkpoint that would push out someone else's, but not one of their own", async () => {
  const { db } = makeFakeDb();
  await createCheckpoint(db, "r_live", "clerk_founder", "Founder's");
  for (let i = 1; i < MAX_CHECKPOINTS_PER_REALM; i++) {
    await createCheckpoint(db, "r_live", "clerk_officer", `CP ${i}`, false);
  }
  await expect(
    createCheckpoint(db, "r_live", "clerk_officer", "One more", false)
  ).rejects.toMatchObject({ code: "FORBIDDEN" });

  const own = makeFakeDb().db;
  for (let i = 0; i < MAX_CHECKPOINTS_PER_REALM; i++) {
    await createCheckpoint(own, "r_live", "clerk_officer", `CP ${i}`, false);
  }
  await expect(
    createCheckpoint(own, "r_live", "clerk_officer", "One more", false)
  ).resolves.toMatchObject({ prunedCount: 1 });
});

it("gives checkpoint creation the long transaction timeout", async () => {
  const { db } = makeFakeDb();
  const spy = jest.spyOn(db, "$transaction");
  await createCheckpoint(db, "r_live", "clerk_founder", "Big realm");
  expect(spy).toHaveBeenCalledWith(expect.any(Function), LONG_TX);
});
