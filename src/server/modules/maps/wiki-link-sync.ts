/**
 * Automatic Feature ↔ Wiki Article Link Sync (Batch 5: Sync and control):
 * Keeps nations, cities, places, rivers, and lakes automatically matched against the local
 * WikiOS `wiki_articles` catalog — matching unlinked features by canonical/disambiguated title,
 * normalizing casing, and flagging broken links without hammering external MediaWiki APIs.
 */
import type { PrismaClient } from "@prisma/client";
import { realmWikiSettings } from "~/lib/realms/realm-wiki-settings";
import { invalidateRealmMap } from "~/server/shared/map-invalidation";
import { isDraftRealm } from "./map-draft-guard";

export type WikiLinkEntityKind = "country" | "city" | "poi" | "river" | "lake";

export interface WikiLinkChange {
  kind: WikiLinkEntityKind;
  id: string;
  name: string;
  previousTitle: string | null;
  matchedTitle: string;
  reason: "auto-linked" | "normalized";
}

export interface BrokenWikiLink {
  kind: WikiLinkEntityKind;
  id: string;
  name: string;
  wikiPageTitle: string;
}

export interface WikiLinkSyncResult {
  scanned: number;
  alreadyLinked: number;
  matched: number;
  updated: number;
  broken: number;
  changes: WikiLinkChange[];
  brokenLinks: BrokenWikiLink[];
}

function normTitle(raw: string): string {
  return raw.trim().replace(/_/g, " ").replace(/\s+/g, " ").toLowerCase();
}

function normSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

interface ArticleIndex {
  byTitle: Map<string, string>;
  bySlug: Map<string, string>;
}

function buildArticleIndex(articles: ReadonlyArray<{ title: string; slug: string }>): ArticleIndex {
  const byTitle = new Map<string, string>();
  const bySlug = new Map<string, string>();
  for (const a of articles) {
    const key = normTitle(a.title);
    if (key && !byTitle.has(key)) byTitle.set(key, a.title);
    const s = normSlug(a.slug || a.title);
    if (s && !bySlug.has(s)) bySlug.set(s, a.title);
  }
  return { byTitle, bySlug };
}

function findArticleMatch(
  index: ArticleIndex,
  name: string,
  countryName?: string | null
): string | null {
  if (countryName) {
    const disambig = index.byTitle.get(normTitle(`${name} (${countryName})`));
    if (disambig) return disambig;
  }
  const exact = index.byTitle.get(normTitle(name));
  if (exact) return exact;
  const bySlug = index.bySlug.get(normSlug(name));
  return bySlug ?? null;
}

interface ScannableEntity {
  kind: WikiLinkEntityKind;
  id: string;
  name: string;
  countryName: string | null;
  wikiPageTitle: string | null;
}

/**
 * Automatically matches and validates Feature ↔ Wiki article links for a realm (or one country).
 * Pass `dryRun: true` to preview matches and broken links without modifying rows.
 */
export async function autoMatchRealmWikiLinks(
  db: PrismaClient,
  realmId: string,
  options: { countryId?: string; dryRun?: boolean } = {}
): Promise<WikiLinkSyncResult> {
  const { countryId, dryRun = false } = options;

  if (await isDraftRealm(db, realmId)) {
    throw new Error("Auto-matching wiki links runs on the live realm map, not inside a draft");
  }

  const realmRow =
    typeof db.realm?.findUnique === "function"
      ? await db.realm.findUnique({ where: { id: realmId }, select: { settings: true } })
      : null;
  const sisterWiki = realmWikiSettings(realmRow?.settings);
  const customWikiSource = sisterWiki && sisterWiki.source !== "ixwiki" ? sisterWiki.source : null;

  const [articles, countries, cities, pois, rivers, lakes] = await Promise.all([
    customWikiSource
      ? typeof db.realmPage?.findMany === "function"
        ? db.realmPage
            .findMany({
              where: { realmId, wikiSource: customWikiSource },
              select: { title: true },
              take: 25_000,
            })
            .then((rows) => rows.map((r) => ({ title: r.title, slug: r.title })))
        : Promise.resolve([])
      : db.wikiArticle.findMany({
          where: { status: { in: ["PUBLISHED", "PROTECTED"] }, namespace: 0 },
          select: { title: true, slug: true },
          take: 25_000,
        }),
    db.country.findMany({
      where: countryId ? { id: countryId, realmId } : { realmId },
      select: { id: true, name: true, wikiPageTitle: true },
      orderBy: { id: "asc" },
      take: 500,
    }),
    db.city.findMany({
      where: countryId
        ? { countryId, country: { realmId }, status: "approved" }
        : { country: { realmId }, status: "approved" },
      select: { id: true, name: true, wikiPageTitle: true, country: { select: { name: true } } },
      orderBy: { id: "asc" },
      take: 3000,
    }),
    db.pointOfInterest.findMany({
      where: countryId
        ? { countryId, country: { realmId }, status: "approved" }
        : { country: { realmId }, status: "approved" },
      select: { id: true, name: true, wikiPageTitle: true, country: { select: { name: true } } },
      orderBy: { id: "asc" },
      take: 3000,
    }),
    db.namedRiver.findMany({
      where: countryId
        ? { countryId, OR: [{ realmId }, { country: { realmId } }], status: "approved" }
        : { OR: [{ realmId }, { country: { realmId } }], status: "approved" },
      select: { id: true, name: true, wikiPageTitle: true, country: { select: { name: true } } },
      orderBy: { id: "asc" },
      take: 2000,
    }),
    db.namedLake.findMany({
      where: countryId
        ? { countryId, OR: [{ realmId }, { country: { realmId } }], status: "approved" }
        : { OR: [{ realmId }, { country: { realmId } }], status: "approved" },
      select: { id: true, name: true, wikiPageTitle: true, country: { select: { name: true } } },
      orderBy: { id: "asc" },
      take: 2000,
    }),
  ]);

  const index = buildArticleIndex(articles);

  const entities: ScannableEntity[] = [
    ...countries.map((c) => ({
      kind: "country" as const,
      id: c.id,
      name: c.name,
      countryName: null,
      wikiPageTitle: c.wikiPageTitle,
    })),
    ...cities.map((c) => ({
      kind: "city" as const,
      id: c.id,
      name: c.name,
      countryName: c.country?.name ?? null,
      wikiPageTitle: c.wikiPageTitle,
    })),
    ...pois.map((p) => ({
      kind: "poi" as const,
      id: p.id,
      name: p.name,
      countryName: p.country?.name ?? null,
      wikiPageTitle: p.wikiPageTitle,
    })),
    ...rivers.map((r) => ({
      kind: "river" as const,
      id: r.id,
      name: r.name,
      countryName: r.country?.name ?? null,
      wikiPageTitle: r.wikiPageTitle,
    })),
    ...lakes.map((l) => ({
      kind: "lake" as const,
      id: l.id,
      name: l.name,
      countryName: l.country?.name ?? null,
      wikiPageTitle: l.wikiPageTitle,
    })),
  ];

  const changes: WikiLinkChange[] = [];
  const brokenLinks: BrokenWikiLink[] = [];
  let alreadyLinked = 0;

  for (const entity of entities) {
    const existing = entity.wikiPageTitle?.trim() || null;
    if (existing) {
      const canonical = index.byTitle.get(normTitle(existing)) ?? index.bySlug.get(normSlug(existing));
      if (!canonical) {
        brokenLinks.push({
          kind: entity.kind,
          id: entity.id,
          name: entity.name,
          wikiPageTitle: existing,
        });
      } else if (canonical !== existing) {
        changes.push({
          kind: entity.kind,
          id: entity.id,
          name: entity.name,
          previousTitle: existing,
          matchedTitle: canonical,
          reason: "normalized",
        });
      } else {
        alreadyLinked += 1;
      }
      continue;
    }

    const match = findArticleMatch(index, entity.name, entity.countryName);
    if (match) {
      changes.push({
        kind: entity.kind,
        id: entity.id,
        name: entity.name,
        previousTitle: null,
        matchedTitle: match,
        reason: "auto-linked",
      });
    }
  }

  let updated = 0;
  if (!dryRun && changes.length > 0) {
    for (const ch of changes) {
      const data = { wikiPageTitle: ch.matchedTitle };
      if (ch.kind === "country") {
        await db.country.update({ where: { id: ch.id }, data });
      } else if (ch.kind === "city") {
        await db.city.update({ where: { id: ch.id }, data });
      } else if (ch.kind === "poi") {
        await db.pointOfInterest.update({ where: { id: ch.id }, data });
      } else if (ch.kind === "river") {
        await db.namedRiver.update({ where: { id: ch.id }, data });
      } else if (ch.kind === "lake") {
        await db.namedLake.update({ where: { id: ch.id }, data });
      }
      updated += 1;
    }
  }

  if (!dryRun && updated > 0) {
    await invalidateRealmMap(db, realmId).catch(() => undefined);
  }

  return {
    scanned: entities.length,
    alreadyLinked,
    matched: changes.length,
    updated,
    broken: brokenLinks.length,
    changes,
    brokenLinks,
  };
}
