import { timingSafeEqual } from "crypto";
import type { PrismaClient } from "@prisma/client";
import {
  DEFAULT_REALM_ID,
  MAP_DRAFT_REALM_STATUS,
  isIxnaySlug,
  realmSlugWhere,
} from "~/lib/realms/realm-ids";
import { isRealmHiddenFrom, isSystemRealm, type RealmActor } from "./realms.access";
import { realmMapAccess } from "./realms.map-access";

export { DEFAULT_REALM_ID };

type ContextDb = Pick<PrismaClient, "realm"> &
  Partial<Pick<PrismaClient, "mapDraft" | "country">>;

function previewTokenMatches(expected: string | null | undefined, supplied: string | null | undefined): boolean {
  if (!expected || !supplied) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(supplied, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Whether `viewer` may see an open `map_draft` realm: its parent realm's map editors (founder, map officers,
 * site admins), or a signed-in authorized read-only previewer (whole-realm member or listed player) presenting
 * the draft's current preview token.
 */
export async function canViewMapDraftRealm(
  db: ContextDb,
  draftRealmId: string,
  viewer?: (RealmActor & { country?: { realmId?: string | null } | null }) | null,
  previewToken?: string | null
): Promise<boolean> {
  const access = await realmMapAccess(db, viewer ?? null, draftRealmId);
  if (access.canEdit) return true;
  const draft = await db.mapDraft?.findUnique({
    where: { draftRealmId },
    select: {
      sourceRealmId: true,
      status: true,
      previewScope: true,
      previewToken: true,
      previewUserIds: true,
    },
  });
  if (!draft || draft.status !== "open" || draft.previewScope === "off") return false;
  // Require a signed-in viewer and, when a preview token is configured, a constant-time token match
  // so regenerating the preview link revokes previously shared URLs immediately.
  if (!viewer) return false;
  if (draft.previewToken && !previewTokenMatches(draft.previewToken, previewToken)) {
    return false;
  }
  if (draft.previewScope === "users") return draft.previewUserIds.includes(viewer.clerkUserId);
  if (draft.previewScope === "realm") {
    if (viewer.country?.realmId === draft.sourceRealmId) return true;
    const ownsInRealm = await db.country?.findFirst({
      where: { ownerUserId: viewer.id, realmId: draft.sourceRealmId },
      select: { id: true },
    });
    return !!ownsInRealm;
  }
  return false;
}

/**
 * The realm a slug names, for `viewer`: null for an unknown slug, and for a draft or generating realm's slug
 * unless the viewer is its staff (AT-6). A system realm's slug resolves to nothing: it is never a place to view.
 * Ixnay's slugs name Ixnay even when it has no realm row.
 */
export async function findRealmIdBySlug(
  db: ContextDb,
  realmSlug: string,
  viewer?: (RealmActor & { country?: { realmId?: string | null } | null }) | null,
  previewToken?: string | null
): Promise<string | null> {
  const realm = await db.realm.findUnique({
    where: realmSlugWhere(realmSlug),
    select: { id: true, status: true, ownerId: true },
  });
  if (realm) {
    if (isSystemRealm(realm)) return null;
    if (realm.status === MAP_DRAFT_REALM_STATUS) {
      return (await canViewMapDraftRealm(db, realm.id, viewer, previewToken)) ? realm.id : null;
    }
    return isRealmHiddenFrom(viewer, realm) ? null : realm.id;
  }
  return isIxnaySlug(realmSlug) ? DEFAULT_REALM_ID : null;
}

/**
 * The realm a viewer is looking at: ?realm=<slug>, else their active nation's realm, else Ixnay (decision 4).
 * A draft or generating realm's slug resolves only for its staff (AT-6); anyone else gets Ixnay, as for an
 * unknown slug.
 */
export async function resolveViewerRealmId(
  db: ContextDb,
  input: {
    realmSlug?: string | null;
    activeRealmId?: string | null;
    viewer?: (RealmActor & { country?: { realmId?: string | null } | null }) | null;
    previewToken?: string | null;
  }
): Promise<string> {
  if (input.realmSlug) {
    return (await findRealmIdBySlug(db, input.realmSlug, input.viewer, input.previewToken)) ?? DEFAULT_REALM_ID;
  }
  return input.activeRealmId ?? DEFAULT_REALM_ID;
}
