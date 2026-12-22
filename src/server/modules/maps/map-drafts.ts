/**
 * Named realm map drafts (Batch 2, Approach A):
 * Each draft is a hidden `map_draft` realm holding a full copy of the source realm's map layers & realm labels,
 * plus the `baseSnapshot` taken when the draft began. Publishing runs a three-way merge and lands as one
 * revertable `MapChangeLog` entry; discarding removes the hidden realm cleanly.
 */
import { LONG_TX } from "./map-change-log";
import { randomBytes } from "crypto";
import { rm } from "node:fs/promises";
import type { Prisma, PrismaClient } from "@prisma/client";
import { MAP_DRAFT_REALM_STATUS } from "~/lib/realms/realm-ids";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { realmRasterDir } from "./realm-rasters.storage";
import {
  applySnapshotToRealm,
  captureRealmSnapshot,
  cloneSnapshotToRealm,
  parseRealmSnapshot,
} from "./map-snapshot";
import {
  computeThreeWayMerge,
  diffSnapshots,
  resolveThreeWayMerge,
  type MapDiffResult,
  type MergeChoice,
  type ThreeWayMergePlan,
} from "./map-merge";

export type DraftPreviewScope = "off" | "users" | "realm";

export interface DraftListItem {
  id: string;
  name: string;
  sourceRealmId: string;
  draftRealmId: string;
  draftSlug: string;
  createdBy: string;
  previewScope: DraftPreviewScope;
  previewToken: string | null;
  previewUserIds: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface DraftContextInfo {
  draftId: string;
  name: string;
  sourceRealmId: string;
  sourceSlug: string;
  sourceName: string;
  draftRealmId: string;
  draftSlug: string;
  previewScope: DraftPreviewScope;
  previewToken: string | null;
  previewUserIds: string[];
}

export interface DraftMergePreview {
  draftId: string;
  name: string;
  draftRealmId: string;
  plan: ThreeWayMergePlan;
}

const asPreviewScope = (raw: string): DraftPreviewScope =>
  raw === "users" || raw === "realm" ? raw : "off";

function makeDraftSlug(sourceSlug: string): string {
  const clean = sourceSlug.replace(/[^a-z0-9-]/gi, "").slice(0, 36).toLowerCase() || "realm";
  return `draft-${clean}-${randomBytes(4).toString("hex")}`;
}

/** A publish takes a few minutes at most (planning a whole realm's regions, then LONG_TX); an older claim is dead. */
const STALE_PUBLISH_MS = 10 * 60_000;

/** Reopens drafts whose publish died half way, so they can be listed, published or discarded again. */
async function releaseStalePublishes(db: PrismaClient, sourceRealmId: string) {
  await db.mapDraft.updateMany({
    where: { sourceRealmId, status: "publishing", updatedAt: { lt: new Date(Date.now() - STALE_PUBLISH_MS) } },
    data: { status: "open" },
  });
}

/** Lists open drafts belonging to `sourceRealmId`, newest first. */
export async function listDrafts(db: PrismaClient, sourceRealmId: string): Promise<DraftListItem[]> {
  await releaseStalePublishes(db, sourceRealmId);
  const drafts = await db.mapDraft.findMany({
    where: { sourceRealmId, status: "open" },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      name: true,
      sourceRealmId: true,
      draftRealmId: true,
      createdBy: true,
      previewScope: true,
      previewToken: true,
      previewUserIds: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  if (drafts.length === 0) return [];
  const realms = await db.realm.findMany({
    where: { id: { in: drafts.map((d) => d.draftRealmId) } },
    select: { id: true, slug: true },
  });
  const slugById = new Map(realms.map((r) => [r.id, r.slug]));
  return drafts.map((d) => ({
    ...d,
    draftSlug: slugById.get(d.draftRealmId) ?? d.draftRealmId,
    previewScope: asPreviewScope(d.previewScope),
  }));
}

/** If `realmId` is an open `map_draft` realm, returns its draft & parent-realm context; otherwise null. */
export async function getDraftContext(
  db: PrismaClient,
  realmId: string
): Promise<DraftContextInfo | null> {
  const draft = await db.mapDraft.findUnique({
    where: { draftRealmId: realmId },
    select: {
      id: true,
      name: true,
      sourceRealmId: true,
      draftRealmId: true,
      status: true,
      previewScope: true,
      previewToken: true,
      previewUserIds: true,
    },
  });
  if (!draft || draft.status !== "open") return null;
  const [source, draftRealm] = await Promise.all([
    db.realm.findUnique({ where: { id: draft.sourceRealmId }, select: { slug: true, name: true } }),
    db.realm.findUnique({ where: { id: draft.draftRealmId }, select: { slug: true } }),
  ]);
  return {
    draftId: draft.id,
    name: draft.name,
    sourceRealmId: draft.sourceRealmId,
    sourceSlug: source?.slug ?? draft.sourceRealmId,
    sourceName: source?.name ?? "Realm",
    draftRealmId: draft.draftRealmId,
    draftSlug: draftRealm?.slug ?? draft.draftRealmId,
    previewScope: asPreviewScope(draft.previewScope),
    previewToken: draft.previewToken,
    previewUserIds: draft.previewUserIds,
  };
}

const MAX_OPEN_DRAFTS = 5;

/** Creates a named private draft by copying the source realm's map into a hidden `map_draft` realm. */
export async function createDraft(
  db: PrismaClient,
  sourceRealmId: string,
  userId: string,
  name: string
): Promise<DraftListItem> {
  const source = await db.realm.findUnique({
    where: { id: sourceRealmId },
    select: { id: true, slug: true, name: true, ownerId: true, status: true, settings: true },
  });
  if (!source) throw new Error("Realm not found");
  if (source.status === MAP_DRAFT_REALM_STATUS) {
    throw new Error("Create drafts from the live realm map, not from another draft");
  }

  // Each draft holds a full copy of the realm map
  const open = await db.mapDraft.count({ where: { sourceRealmId, status: "open" } });
  if (open >= MAX_OPEN_DRAFTS) throw new Error(`A realm can have ${MAX_OPEN_DRAFTS} open drafts: publish or discard one first`);
  const trimmed = name.trim();
  const baseSnapshot = await captureRealmSnapshot(db, sourceRealmId);
  const draftSlug = makeDraftSlug(source.slug);

  const created = await db.$transaction(async (tx) => {
    const draftRealm = await tx.realm.create({
      data: {
        slug: draftSlug,
        name: `${source.name} · ${trimmed}`,
        ownerId: source.ownerId,
        status: MAP_DRAFT_REALM_STATUS,
        visibility: "unlisted",
        isSystem: false,
        settings: source.settings === null ? undefined : (source.settings as Prisma.InputJsonValue),
      },
      select: { id: true, slug: true },
    });

    await cloneSnapshotToRealm(tx, draftRealm.id, baseSnapshot, userId);

    const row = await tx.mapDraft.create({
      data: {
        sourceRealmId,
        draftRealmId: draftRealm.id,
        name: trimmed,
        createdBy: userId,
        baseSnapshot: baseSnapshot as unknown as Prisma.InputJsonValue,
        status: "open",
        previewScope: "off",
      },
      select: {
        id: true,
        name: true,
        sourceRealmId: true,
        draftRealmId: true,
        createdBy: true,
        previewScope: true,
        previewToken: true,
        previewUserIds: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    return { ...row, draftSlug: draftRealm.slug };
  }, LONG_TX);

  return {
    ...created,
    previewScope: asPreviewScope(created.previewScope),
  };
}

/** Computes the three-way merge plan (auto-apply + conflicts) and live-vs-draft comparison for an open draft. */
export async function previewDraftMerge(
  db: PrismaClient,
  draftId: string,
  sourceRealmId: string
): Promise<DraftMergePreview | null> {
  const draft = await db.mapDraft.findFirst({
    where: { id: draftId, sourceRealmId, status: "open" },
    select: { id: true, name: true, draftRealmId: true, baseSnapshot: true },
  });
  if (!draft) return null;

  const base = parseRealmSnapshot(draft.baseSnapshot);
  const [live, currentDraft] = await Promise.all([
    captureRealmSnapshot(db, sourceRealmId),
    captureRealmSnapshot(db, draft.draftRealmId),
  ]);

  return {
    draftId: draft.id,
    name: draft.name,
    draftRealmId: draft.draftRealmId,
    plan: computeThreeWayMerge(base, live, currentDraft),
  };
}

/** Compares an open draft against its live source realm (used by admins and read-only preview viewers). */
export async function compareDraftToLive(
  db: PrismaClient,
  draftRealmId: string
): Promise<{ name: string; diff: MapDiffResult } | null> {
  const draft = await db.mapDraft.findUnique({
    where: { draftRealmId },
    select: { name: true, sourceRealmId: true, status: true },
  });
  if (!draft || draft.status !== "open") return null;
  const [live, currentDraft] = await Promise.all([
    captureRealmSnapshot(db, draft.sourceRealmId),
    captureRealmSnapshot(db, draftRealmId),
  ]);
  return { name: draft.name, diff: diffSnapshots(live, currentDraft) };
}

export class DraftPublishPermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftPublishPermissionError";
  }
}

const DRAFT_COASTLINE_LAYERS = new Set([
  "background",
  "altitudes",
  "climate",
  "rivers",
  "lakes",
  "icecaps",
]);

/** Removes all temporary rows and raster tiles belonging to a draft realm copy. */
async function cleanupDraftRealm(db: PrismaClient, draftRealmId: string): Promise<void> {
  await db.$transaction(
    async (tx) => {
      if (typeof tx.mapImportJob?.deleteMany === "function") {
        await tx.mapImportJob.deleteMany({ where: { realmId: draftRealmId } });
      }
      await tx.mapEditRequest.deleteMany({ where: { realmId: draftRealmId } });
      await tx.sharedVertex.deleteMany({ where: { realmId: draftRealmId } });
      await tx.namedRiver.deleteMany({ where: { realmId: draftRealmId } });
      await tx.namedLake.deleteMany({ where: { realmId: draftRealmId } });
      await tx.transportRoute.deleteMany({ where: { realmId: draftRealmId } });
      await tx.mapLayer.deleteMany({ where: { realmId: draftRealmId } });
      await tx.mapLabel.deleteMany({ where: { realmId: draftRealmId } });
      await tx.mapChangeLog.deleteMany({ where: { realmId: draftRealmId } });
      await tx.realm.deleteMany({ where: { id: draftRealmId, status: MAP_DRAFT_REALM_STATUS } });
    },
    { timeout: 60_000 }
  );
  const rasterDir = realmRasterDir(draftRealmId);
  if (rasterDir) {
    await rm(rasterDir, { recursive: true, force: true }).catch(() => undefined);
  }
  await invalidateRealmMap(db, draftRealmId).catch(() => undefined);
}

/** The draft is already published or discarded: a failed cleanup is logged (the hidden copy is left), not reported as a failed publish. */
async function cleanupAfterSuccess(db: PrismaClient, draftRealmId: string) {
  await cleanupDraftRealm(db, draftRealmId).catch((err) =>
    console.error(`[map-drafts] could not remove draft realm ${draftRealmId}:`, err)
  );
}

/**
 * Publishes an open draft onto `sourceRealmId` using three-way merge + explicit conflict resolutions.
 * Lands as ONE revertable `MapChangeLog` entry and removes the temporary draft realm copy.
 */
export async function publishDraft(
  db: PrismaClient,
  draftId: string,
  sourceRealmId: string,
  userId: string,
  resolutions: Record<string, MergeChoice>,
  permissions?: { canEditCoastline?: boolean; canDeleteShape?: boolean }
): Promise<{ changeId: string | null; touchedCount: number; name: string } | null> {
  await releaseStalePublishes(db, sourceRealmId);
  const draft = await db.mapDraft.findFirst({
    where: { id: draftId, sourceRealmId, status: "open" },
    select: { id: true, name: true, draftRealmId: true, baseSnapshot: true },
  });
  if (!draft) return null;

  // Atomically claim the open draft so concurrent publish/discard requests cannot race. The claim's own timestamp
  // tells it from a later one, should this publish outlive STALE_PUBLISH_MS.
  const claimedAt = new Date();
  const ownClaim = { id: draft.id, sourceRealmId, status: "publishing", updatedAt: claimedAt };
  const claimed = await db.mapDraft.updateMany({
    where: { id: draft.id, sourceRealmId, status: "open" },
    data: { status: "publishing", updatedAt: claimedAt },
  });
  if (claimed.count === 0) return null;

  let applied: Awaited<ReturnType<typeof applySnapshotToRealm>>;
  try {
    const base = parseRealmSnapshot(draft.baseSnapshot);
    const liveReadAt = new Date();
    const [live, currentDraft] = await Promise.all([
      captureRealmSnapshot(db, sourceRealmId),
      captureRealmSnapshot(db, draft.draftRealmId),
    ]);

    const missingCoastline = permissions?.canEditCoastline === false;
    const missingDeleteShape = permissions?.canDeleteShape === false;
    if (missingCoastline || missingDeleteShape) {
      const plan = computeThreeWayMerge(base, live, currentDraft);
      const appliedItems = [
        ...plan.cleanChanges,
        ...plan.conflicts.filter((cf) => resolutions[cf.key] === "draft"),
      ];
      if (
        missingCoastline &&
        appliedItems.some((item) => item.layerType && DRAFT_COASTLINE_LAYERS.has(item.layerType))
      ) {
        throw new DraftPublishPermissionError(
          'You need the "Edit coastlines & islands" permission from the realm founder to publish landmass, elevation, or physical layer changes'
        );
      }
      if (
        missingDeleteShape &&
        appliedItems.some((item) => {
          if (item.kind !== "nation") return false;
          return "status" in item ? item.status === "removed" : item.draftStatus === "removed";
        })
      ) {
        throw new DraftPublishPermissionError(
          'You need the "Delete nation shapes" permission from the realm founder to publish deleted nation shapes'
        );
      }
    }

    const merged = resolveThreeWayMerge(base, live, currentDraft, resolutions);
    applied = await applySnapshotToRealm(db, sourceRealmId, merged, {
      userId,
      kind: "draft-published",
      summary: `Published draft "${draft.name}"`,
      liveReadAt,
      expectedLiveCounts: {
        activeLayers: live.layers.length,
        labels: live.labels.length,
        rivers: live.realmRivers?.length ?? 0,
        lakes: live.realmLakes?.length ?? 0,
        routes: live.realmRoutes?.length ?? 0,
      },
      // Mark the draft published inside the same transaction so a post-commit failure can never wedge it in "publishing".
      onBeforeCommit: async (tx, changeId) => {
        const finished = await tx.mapDraft.updateMany({
          where: ownClaim,
          data: {
            status: "published",
            publishedAt: new Date(),
            publishedBy: userId,
            publishChangeId: changeId,
            previewScope: "off",
            previewToken: null,
            baseSnapshot: {},
          },
        });
        if (finished.count === 0) throw new Error("This publish took too long and was taken over. Open the draft again.");
      },
    });
  } catch (err) {
    // Release the claim if merge/apply failed so the editor can retry cleanly.
    await db.mapDraft.updateMany({ where: ownClaim, data: { status: "open" } }).catch(() => undefined);
    throw err;
  }

  await cleanupAfterSuccess(db, draft.draftRealmId);

  return { changeId: applied.changeId, touchedCount: applied.touchedCount, name: draft.name };
}

/** Discards an open draft and deletes its hidden draft realm copy. */
export async function discardDraft(
  db: PrismaClient,
  draftId: string,
  sourceRealmId: string
): Promise<boolean> {
  await releaseStalePublishes(db, sourceRealmId);
  const draft = await db.mapDraft.findFirst({
    where: { id: draftId, sourceRealmId, status: "open" },
    select: { id: true, draftRealmId: true },
  });
  if (!draft) return false;
  // Claim it: a publish starting at the same moment must not read an emptied draft
  const claimed = await db.mapDraft.updateMany({
    where: { id: draft.id, sourceRealmId, status: "open" },
    data: {
      status: "discarded",
      previewScope: "off",
      previewToken: null,
      previewUserIds: [],
      baseSnapshot: {},
    },
  });
  if (claimed.count === 0) return false;
  await cleanupAfterSuccess(db, draft.draftRealmId);
  return true;
}

/** Configures read-only preview sharing (off, chosen players, or whole realm) and returns the shareable path. */
export async function updateDraftPreview(
  db: PrismaClient,
  draftId: string,
  sourceRealmId: string,
  input: { scope: DraftPreviewScope; userIds?: string[]; regenerateToken?: boolean }
): Promise<{
  draftId: string;
  previewScope: DraftPreviewScope;
  previewToken: string | null;
  previewUserIds: string[];
  previewPath: string | null;
} | null> {
  const draft = await db.mapDraft.findFirst({
    where: { id: draftId, sourceRealmId, status: "open" },
    select: { id: true, draftRealmId: true, previewToken: true, previewUserIds: true },
  });
  if (!draft) return null;

  const nextToken =
    input.scope === "off"
      ? null
      : input.regenerateToken || !draft.previewToken
        ? randomBytes(18).toString("base64url")
        : draft.previewToken;
  const nextUsers =
    input.scope === "users"
      ? [...new Set((input.userIds ?? draft.previewUserIds).map((s) => s.trim()).filter(Boolean))]
      : [];

  await db.mapDraft.update({
    where: { id: draft.id },
    data: {
      previewScope: input.scope,
      previewToken: nextToken,
      previewUserIds: nextUsers,
    },
  });

  const draftRealm = await db.realm.findUnique({
    where: { id: draft.draftRealmId },
    select: { slug: true },
  });
  const slug = draftRealm?.slug ?? draft.draftRealmId;
  const previewPath = nextToken
    ? `/maps?realm=${encodeURIComponent(slug)}&preview=${encodeURIComponent(nextToken)}`
    : null;

  return {
    draftId: draft.id,
    previewScope: input.scope,
    previewToken: nextToken,
    previewUserIds: nextUsers,
    previewPath,
  };
}
