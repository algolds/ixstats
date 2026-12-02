/**
 * Realm region pages (docs/history/specs/2026-10-05-realm-regions-design.md): directory tags and officer powers.
 * Client-safe.
 */

/** The fixed tag list founders choose from; the directory filters by them. */
export const REALM_TAGS = [
  "Roleplay",
  "Modern",
  "Historical",
  "Alternate history",
  "Fantasy",
  "Sci-fi",
  "Diplomacy",
  "Economy",
  "Military",
  "Lore-heavy",
  "Casual",
  "New players welcome",
] as const;

export type RealmTag = (typeof REALM_TAGS)[number];

export const MAX_REALM_TAGS = 5;

/**
 * What an officer may be given. The founder (and site admins) hold all of them, and alone appoint officers and
 * hand the realm over.
 */
export const REALM_POWERS = ["appearance", "board", "diplomacy", "claims", "map"] as const;

export type RealmPower = (typeof REALM_POWERS)[number];

/**
 * Granular map powers (Batch 5: Sync and control):
 * - Classic sub-powers (`MAP_CLASSIC_POWERS`): existing officers with `"map"` inherit all four until
 *   the founder explicitly scopes them (`MAP_SCOPED_FLAG`); founders can also grant them separately.
 * - Advanced sub-powers (`MAP_FOUNDER_ONLY_POWERS`): start founder-only until explicitly granted.
 */
export const MAP_CLASSIC_POWERS = [
  "map_import",
  "map_revert",
  "map_approve",
  "map_generate",
] as const;

export const MAP_FOUNDER_ONLY_POWERS = [
  "map_coastline",
  "map_delete_shape",
  "map_restore_checkpoint",
] as const;

export const MAP_GRANULAR_POWERS = [...MAP_CLASSIC_POWERS, ...MAP_FOUNDER_ONLY_POWERS] as const;

export type MapOfficerPower = (typeof MAP_GRANULAR_POWERS)[number];

/** Stored alongside `"map"` once a founder customises an officer's granular map powers. */
export const MAP_SCOPED_FLAG = "map_scoped" as const;

export const ALL_GRANTABLE_REALM_POWERS = [
  ...REALM_POWERS,
  ...MAP_GRANULAR_POWERS,
  MAP_SCOPED_FLAG,
] as const;

export type GrantableRealmPower = (typeof ALL_GRANTABLE_REALM_POWERS)[number];

export const MAP_POWER_LABELS: Record<MapOfficerPower, string> = {
  map_import: "Import maps",
  map_revert: "Revert others' edits",
  map_approve: "Approve map requests",
  map_generate: "Generate worlds",
  map_coastline: "Edit coastlines & islands",
  map_delete_shape: "Delete nation shapes",
  map_restore_checkpoint: "Restore checkpoints",
};

export const MAP_POWER_DESCRIPTIONS: Record<MapOfficerPower, string> = {
  map_import: "Upload and apply PNG, SVG, or GeoJSON map imports",
  map_revert: "Revert history entries created by other editors",
  map_approve: "Approve or reject players' pending map edit requests",
  map_generate: "Run the procedural world generator and apply new worlds",
  map_coastline: "Grow or cut land and add or remove islands (founder-only by default)",
  map_delete_shape: "Remove a nation's shape and regions from the map (founder-only by default)",
  map_restore_checkpoint: "Restore the entire realm map to an earlier checkpoint (founder-only by default)",
};

/**
 * Expands a stored `RealmOfficer.powers` list into the effective granular map powers that officer holds.
 * Legacy officers with `"map"` (and no explicit scoping) keep all four classic powers, while the three
 * founder-only powers stay off unless explicitly granted.
 */
export function expandOfficerMapPowers(rawPowers: readonly string[]): MapOfficerPower[] {
  const set = new Set(rawPowers);
  const hasExplicitGranular =
    set.has(MAP_SCOPED_FLAG) || MAP_GRANULAR_POWERS.some((p) => set.has(p));
  const out = new Set<MapOfficerPower>();
  if (set.has("map") && !hasExplicitGranular) {
    for (const p of MAP_CLASSIC_POWERS) out.add(p);
  }
  for (const p of MAP_GRANULAR_POWERS) {
    if (set.has(p)) out.add(p);
  }
  return MAP_GRANULAR_POWERS.filter((p) => out.has(p));
}

export const REALM_POWER_LABELS: Record<RealmPower, string> = {
  appearance: "Factbook, header, rules and links",
  board: "Forum moderation",
  diplomacy: "Embassies and polls",
  claims: "Claims",
  map: "Map",
};

/** What each power lets an officer do, shown beside its checkbox in the Officers section. */
export const REALM_POWER_DESCRIPTIONS: Record<RealmPower, string> = {
  appearance: "Edit the factbook, banner, description and tags",
  board: "Moderate the realm's forum section: hide, lock, warn and ban",
  diplomacy: "Propose and answer embassies, and run the realm poll",
  claims: "Review players' claims on the realm's nations",
  map: "Edit the realm's map, borders and labels, and import maps",
};

/** The officer title a previous founder keeps when the realm is handed over and they stay on as an officer. */
export const FORMER_FOUNDER_TITLE = "Former founder";

/** A board post flagged for embassies carries this pseudo-hashtag, naming the realm it was posted in. */
export const embassyPostTag = (realmId: string) => `embassy:${realmId}`;

/** One embassy per pair of realms, whichever proposed it. */
export const embassyPairKey = (a: string, b: string) => [a, b].sort().join(":");

/** `Realm.ownerId` of a realm no player founds yet: staff administer it. */
export const STAFF_FOUNDER_ID = "system";

export const MAX_OFFICERS = 12;

/** The most founding members a realm lists in its header. */
export const MAX_FOUNDERS = 12;

/** A founder's or officer's page: their passport when they have a handle, else their nation here (null: neither). */
export function personHref(person: {
  handle: string | null;
  nation: { slug: string | null } | null;
}): string | null {
  if (person.handle) return `/@${encodeURIComponent(person.handle)}`;
  return person.nation?.slug ? `/countries/${person.nation.slug}` : null;
}

/** What a realm's happenings are made of, each with the label its filter shows. */
export const HAPPENING_KINDS = ["nation", "claim", "embassy", "officer", "activity"] as const;

export type HappeningKind = (typeof HAPPENING_KINDS)[number];

export const HAPPENING_KIND_LABELS: Record<HappeningKind, string> = {
  nation: "New nations",
  claim: "Claims",
  embassy: "Embassies",
  officer: "Officers",
  activity: "Nation events",
};

/**
 * Images the site serves itself, stored without the base path: an upload through `/api/upload/image` (type, 5MB
 * limit and SVG sanitizing checked there; served from `UPLOADS_URL_PREFIX`, `src/server/shared/upload-storage.ts`,
 * under a generated `uploaded_…` name), an outside image the repository picker copied in
 * (`/api/download/external-image`, `downloaded_…`), or a wiki file through the image-only MediaWiki media proxy.
 */
const SITE_IMAGES = [
  /^\/images\/(?:uploads\/uploaded|downloaded\/downloaded)_[A-Za-z0-9_.-]+$/,
  /^\/api\/mediawiki\/[a-z]+\/[^\s\\?#]+$/,
];

/**
 * A realm banner, thumbnail or emblem: an `https://` image address, or an image the site serves (an upload or an
 * image picked from the repository). Empty means "none".
 */
export function isRealmImageUrl(url: string): boolean {
  const value = url.trim();
  if (value === "") return true;
  if (SITE_IMAGES.some((pattern) => pattern.test(value))) return !value.includes("..");
  return /^https:\/\/[^\s]+$/i.test(value);
}

/** "12 nations · 4 open to claim", "1 nation"; null for a realm with no nations. */
export function realmCountsLine(nationCount: number, openCount: number): string | null {
  if (nationCount < 1) return null;
  const nations = `${nationCount} ${nationCount === 1 ? "nation" : "nations"}`;
  return openCount > 0 ? `${nations} · ${openCount} open to claim` : nations;
}
