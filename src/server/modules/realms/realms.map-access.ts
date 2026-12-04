/**
 * Who edits a realm's map (borders, region links, labels, map settings): site admins, the founder and officers
 * holding the `map` power, in their own realm only. Ixnay stays with site admins.
 */
import type { PrismaClient } from "@prisma/client";
import { DEFAULT_REALM_ID, MAP_DRAFT_REALM_STATUS } from "~/lib/realms/realm-ids";
import {
  MAP_GRANULAR_POWERS,
  type MapOfficerPower,
} from "~/lib/realms/realm-region";
import {
  canEditRealmMap,
  canModerateRealm,
  isSiteAdmin,
  mapOfficerPowers,
  type RealmActor,
} from "./realms.access";

export type MapPowerFlags = Record<MapOfficerPower, boolean>;

const NO_MAP_POWERS: MapPowerFlags = {
  map_import: false,
  map_revert: false,
  map_approve: false,
  map_generate: false,
  map_coastline: false,
  map_delete_shape: false,
  map_restore_checkpoint: false,
};

const ALL_MAP_POWERS: MapPowerFlags = {
  map_import: true,
  map_revert: true,
  map_approve: true,
  map_generate: true,
  map_coastline: true,
  map_delete_shape: true,
  map_restore_checkpoint: true,
};

function toPowerFlags(powers: readonly MapOfficerPower[]): MapPowerFlags {
  const set = new Set(powers);
  return Object.fromEntries(MAP_GRANULAR_POWERS.map((p) => [p, set.has(p)])) as MapPowerFlags;
}

export interface RealmMapAccess {
  /** May edit the map (`canEditRealmMap`), and the realm is not archived (archived realms are read-only). */
  canEdit: boolean;
  /** Founder powers (the founder or a site admin): needed to overwrite nations' stated land area. */
  isFounder: boolean;
  /** Granular map powers held in this realm (all true for founder/site admin; false when archived). */
  mapPowers: MapPowerFlags;
  /** Why editing is refused, when it is. */
  reason: string | null;
}

type MapAccessDb = Pick<PrismaClient, "realm"> & Partial<Pick<PrismaClient, "mapDraft">>;

/** What `actor` may do on the map of realm `realmId` (an id, as `viewerRealmId` resolves it). */
export async function realmMapAccess(
  db: MapAccessDb,
  actor: RealmActor | null,
  realmId: string
): Promise<RealmMapAccess> {
  if (!actor)
    return { canEdit: false, isFounder: false, mapPowers: NO_MAP_POWERS, reason: "Sign in to edit the map" };
  const admin = isSiteAdmin(actor);
  if (!admin && realmId === DEFAULT_REALM_ID) {
    return {
      canEdit: false,
      isFounder: false,
      mapPowers: NO_MAP_POWERS,
      reason: "Only site staff edit Ixnay's map",
    };
  }
  const realm = await db.realm.findUnique({
    where: { id: realmId },
    select: {
      id: true,
      ownerId: true,
      status: true,
      officers: { select: { userId: true, powers: true } },
    },
  });
  if (!realm) {
    if (admin && realmId === DEFAULT_REALM_ID) {
      return { canEdit: true, isFounder: true, mapPowers: ALL_MAP_POWERS, reason: null };
    }
    return { canEdit: false, isFounder: false, mapPowers: NO_MAP_POWERS, reason: "Realm not found" };
  }
  // A map draft inherits edit permissions from its source realm (open drafts only — even for site admins).
  if (realm.status === MAP_DRAFT_REALM_STATUS) {
    const draft = await db.mapDraft?.findUnique({
      where: { draftRealmId: realmId },
      select: { sourceRealmId: true, status: true },
    });
    if (!draft || draft.status !== "open") {
      return {
        canEdit: false,
        isFounder: false,
        mapPowers: NO_MAP_POWERS,
        reason: "This draft is no longer open",
      };
    }
    return realmMapAccess(db, actor, draft.sourceRealmId);
  }
  const isFounder = admin || canModerateRealm(actor, realm);
  if (realm.status === "archived") {
    return {
      canEdit: false,
      isFounder,
      mapPowers: NO_MAP_POWERS,
      reason: "This realm is archived and its map can't be changed",
    };
  }
  if (admin) {
    return { canEdit: true, isFounder: true, mapPowers: ALL_MAP_POWERS, reason: null };
  }
  const grantedPowers = mapOfficerPowers(actor, realm, realm.officers);
  const canEdit = canEditRealmMap(actor, realm, realm.officers);
  if (!canEdit && grantedPowers.length === 0) {
    return {
      canEdit: false,
      isFounder,
      mapPowers: NO_MAP_POWERS,
      reason: "Only the realm's founder and officers with the Map power edit its map",
    };
  }
  return {
    canEdit,
    isFounder,
    mapPowers: toPowerFlags(grantedPowers),
    reason: canEdit ? null : "You don't have general map editing permission in this realm",
  };
}
