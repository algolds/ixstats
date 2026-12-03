import type { PrismaClient } from "@prisma/client";
import type { MapUpdateEvent } from "~/lib/maps/map-update-bus";
import { DEFAULT_REALM_ID } from "~/lib/realms/realm-ids";
import { isRealmPublished } from "~/server/modules/realms/realms.access";

// Most map writes name a country, not a realm. The live-sync stream gives each such change the country's realm
// before it goes out, so a viewer of another realm can ignore it. A country's realm almost never changes, and every
// connected viewer asks for every change, so the answer is memoised per country (the pending lookup too, which
// connections share).

const REALM_TTL_MS = 60_000;
const STATUS_TTL_MS = 30_000;
const MAX_COUNTRIES = 2_000;
const MAX_REALMS = 500;

type EventRealmDb = {
  country: Pick<PrismaClient["country"], "findUnique">;
  realm?: Pick<PrismaClient["realm"], "findUnique">;
};

const realmOfCountry = new Map<string, { at: number; realm: Promise<string | undefined> }>();
const realmPublishedCache = new Map<string, { at: number; pub: Promise<boolean> }>();

function lookupRealm(db: EventRealmDb, countryId: string): Promise<string | undefined> {
  const hit = realmOfCountry.get(countryId);
  if (hit && Date.now() - hit.at < REALM_TTL_MS) return hit.realm;
  if (realmOfCountry.size >= MAX_COUNTRIES) realmOfCountry.clear();
  const realm = db.country
    .findUnique({ where: { id: countryId }, select: { realmId: true } })
    .then((row) => row?.realmId)
    .catch(() => {
      realmOfCountry.delete(countryId);
      return undefined;
    });
  realmOfCountry.set(countryId, { at: Date.now(), realm });
  return realm;
}

/**
 * Whether `realmId` is a published public realm whose live-sync events may be relayed on the unauthenticated
 * `/api/sse/map-updates` stream. Private `map_draft`, `draft`, and `generating` realms return `false`.
 */
export function isPublicEventRealm(
  db: Pick<EventRealmDb, "realm">,
  realmId: string | undefined
): Promise<boolean> {
  if (!realmId || realmId === DEFAULT_REALM_ID) return Promise.resolve(true);
  if (typeof db.realm?.findUnique !== "function") return Promise.resolve(true);
  const hit = realmPublishedCache.get(realmId);
  if (hit && Date.now() - hit.at < STATUS_TTL_MS) return hit.pub;
  if (realmPublishedCache.size >= MAX_REALMS) realmPublishedCache.clear();
  const pub = db.realm
    .findUnique({ where: { id: realmId }, select: { status: true } })
    .then((row) => (row ? isRealmPublished(realmId, row.status) : false))
    .catch(() => {
      realmPublishedCache.delete(realmId);
      return false;
    });
  realmPublishedCache.set(realmId, { at: Date.now(), pub });
  return pub;
}

/** Clears cached realm visibility (for unit tests). */
export function clearEventRealmCachesForTests(): void {
  realmOfCountry.clear();
  realmPublishedCache.clear();
}

/**
 * The event with the realm of its country when the writer named only the country. An event that names a realm, or
 * neither, or a country with no answer (unknown, or the lookup failed) is returned as it is: every realm's viewers
 * then treat it as their own.
 */
export async function resolveEventRealm(
  db: EventRealmDb,
  event: MapUpdateEvent
): Promise<MapUpdateEvent> {
  if (event.realmId || !event.countryId) return event;
  const realmId = await lookupRealm(db, event.countryId);
  return realmId ? { ...event, realmId } : event;
}
