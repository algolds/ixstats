/**
 * Helpers for isolating private `map_draft` realm edits from live player records.
 * While an editor works inside a `map_draft` realm, live `Country`, `Subdivision`, `BorderHistory`,
 * and country-scoped place writes are deferred until `publishDraft`.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { MAP_DRAFT_REALM_STATUS } from "~/lib/realms/realm-ids";

type GuardDb = Partial<Pick<PrismaClient, "realm" | "mapDraft">> | Prisma.TransactionClient;

/** True when `realmId` is a hidden `map_draft` realm whose live side-effects must wait for publish. */
export async function isDraftRealm(db: GuardDb, realmId: string): Promise<boolean> {
  const realm = await db.realm?.findUnique({
    where: { id: realmId },
    select: { status: true },
  });
  return realm?.status === MAP_DRAFT_REALM_STATUS;
}

/**
 * Returns the live source realm ID when `realmId` is an open `map_draft` realm, or `realmId` itself
 * for a normal live realm. Used when validating that a linked `Country` belongs to the realm.
 */
export async function resolveSourceRealmIdForDraft(
  db: GuardDb,
  realmId: string
): Promise<string> {
  const draft = await db.mapDraft?.findUnique({
    where: { draftRealmId: realmId },
    select: { sourceRealmId: true },
  });
  return draft?.sourceRealmId ?? realmId;
}
