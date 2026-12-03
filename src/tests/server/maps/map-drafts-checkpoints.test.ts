/** @jest-environment node */
jest.mock("~/lib/country-geo", () => ({
  syncCountryGeometryFromMapLayer: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("~/server/shared/map-invalidation", () => ({
  invalidateRealmMap: jest.fn().mockResolvedValue(1),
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
  previewDraftMerge,
  publishDraft,
  updateDraftPreview,
} from "~/server/modules/maps/map-drafts";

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

  const matches = (row: Record<string, unknown>, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (v === undefined) return true;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const cond = v as Record<string, unknown>;
        if ("in" in cond) return (cond.in as unknown[]).includes(row[k]);
        if ("notIn" in cond) return !(cond.notIn as unknown[]).includes(row[k]);
        if ("gt" in cond) return (row[k] as Date) > (cond.gt as Date);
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
        for (const r of hits) mapDrafts.set(r.id as string, { ...r, ...data, updatedAt: new Date() });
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
    country: {
      findFirst: async () => null,
    },
    // Draft-realm tables the fake keeps no rows for
    mapEditRequest: { deleteMany: async () => ({ count: 0 }) },
    sharedVertex: { deleteMany: async () => ({ count: 0 }) },
    namedRiver: { deleteMany: async () => ({ count: 0 }) },
    namedLake: { deleteMany: async () => ({ count: 0 }) },
    transportRoute: { deleteMany: async () => ({ count: 0 }) },
  };

  return { db: db as unknown as PrismaClient, realms, mapLayers, mapCheckpoints, mapDrafts, mapChangeLogs };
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
});
