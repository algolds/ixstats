/**
 * Lore health: the corpus measures the lore groundwork is judged by, read-only, from the database
 * (docs/superpowers/specs/2026-11-20-lore-groundwork-design.md, "Corpus health measure"). Run it before and after
 * each phase; the maintainer runbook is docs/systems/lore-canon-tiers.md.
 *   bun scripts/audit/lore-health.ts [--json]
 * IxWiki only (`source = 'ixwiki'`). Link coverage counts published pages that are not redirects. Orphans and hubs
 * count prose links only, written in a live main-namespace page, with a link to a redirect counted for the page the
 * redirect points at (the same edges the why-chain walks). Tier counts cover every main-namespace page.
 */
import { db } from "~/server/db";
import { DEFAULT_REALM_ID } from "~/lib/realms/realm-ids";
import { canonicalizeTitle } from "~/lib/wiki-os/core/title";

const SOURCE = "ixwiki";
const WEAK_HUB_LINKS = 5;
const RED_TITLE_LIMIT = 20;

export interface HealthMetrics {
  /** Published pages whose wikitext has a `[[`, and how many of them have at least one `wiki_links` row. */
  linkCoverage: { pagesWithLinks: number; pagesCovered: number; percent: number };
  /** Main-namespace pages that are not redirects with no inbound prose link from another page. */
  orphans: number;
  hubs: { total: number; fewerThanFive: number; none: number };
  /** Effective tier counts; `unrecorded` is pages with no tier record yet. */
  tiers: {
    common_core: number;
    canon: number;
    draft: number;
    future: number;
    non_canon: number;
    unrecorded: number;
  };
  pending: { owner: number; steward: number };
  redTitles: Array<{ title: string; pages: number }>;
}

/** The report as printed: one metric per line, the red titles listed below. */
export function formatHealthReport(metrics: HealthMetrics): string {
  const { linkCoverage, hubs, tiers, pending, redTitles } = metrics;
  const reds =
    redTitles.length === 0
      ? ["  none"]
      : redTitles.map((red) => `  ${String(red.pages).padStart(5)}  ${red.title}`);
  return [
    `Link coverage: ${linkCoverage.percent}% (${linkCoverage.pagesCovered} of ${linkCoverage.pagesWithLinks} pages with links have link rows)`,
    `Orphans: ${metrics.orphans}`,
    `Hubs: ${hubs.total}`,
    `Hubs with fewer than ${WEAK_HUB_LINKS} inbound prose links: ${hubs.fewerThanFive}`,
    `Hubs with no inbound prose links: ${hubs.none}`,
    `Common Core: ${tiers.common_core}`,
    `Canon: ${tiers.canon}`,
    `Draft: ${tiers.draft}`,
    `Future: ${tiers.future}`,
    `Non-canon: ${tiers.non_canon}`,
    `No tier record: ${tiers.unrecorded}`,
    `Pending for owners: ${pending.owner}`,
    `Pending for stewards: ${pending.steward}`,
    `Most-linked red titles (pages linking):`,
    ...reds,
  ].join("\n");
}

async function linkCoverage(): Promise<HealthMetrics["linkCoverage"]> {
  const [row] = await db.$queryRaw<Array<{ pagesWithLinks: number; pagesCovered: number }>>`
    SELECT COUNT(*)::int AS "pagesWithLinks",
           COUNT(*) FILTER (
             WHERE EXISTS (SELECT 1 FROM wiki_links l WHERE l."sourceArticleId" = a.id)
           )::int AS "pagesCovered"
    FROM wiki_articles a
    WHERE a.source = ${SOURCE} AND a.status = 'PUBLISHED' AND a."redirectTargetSlug" IS NULL
      AND a.wikitext LIKE '%[[%'`;
  const { pagesWithLinks, pagesCovered } = row ?? { pagesWithLinks: 0, pagesCovered: 0 };
  const percent =
    pagesWithLinks === 0 ? 0 : Math.round((pagesCovered / pagesWithLinks) * 1000) / 10;
  return { pagesWithLinks, pagesCovered, percent };
}

interface Inbound {
  title: string;
  inbound: number;
}

/** Every live main-namespace page with the number of other pages that link to it in prose. */
async function inboundCounts(): Promise<Inbound[]> {
  return db.$queryRaw<Inbound[]>`
    WITH live AS (
      SELECT id, title FROM wiki_articles
      WHERE source = ${SOURCE} AND namespace = 0 AND status = 'PUBLISHED' AND "redirectTargetSlug" IS NULL
    ),
    edges AS (
      SELECT l."sourceArticleId" AS src, d.id AS dst
      FROM wiki_links l
      JOIN live s ON s.id = l."sourceArticleId"
      JOIN live d ON d.id = l."targetArticleId"
      WHERE l."isProse"
      UNION
      SELECT l."sourceArticleId", d.id
      FROM wiki_links l
      JOIN live s ON s.id = l."sourceArticleId"
      JOIN wiki_articles r ON r.id = l."targetArticleId"
        AND r.source = ${SOURCE} AND r.namespace = 0 AND r.status = 'PUBLISHED'
      JOIN live d ON d.title = r."redirectTargetSlug"
      WHERE l."isProse"
    )
    SELECT live.title, COUNT(DISTINCT e.src) FILTER (WHERE e.src <> live.id)::int AS inbound
    FROM live LEFT JOIN edges e ON e.dst = live.id
    GROUP BY live.id, live.title`;
}

/** The main pages of the default realm's nations, as canonical titles. */
async function hubTitles(): Promise<Set<string>> {
  const countries = await db.country.findMany({
    where: { realmId: DEFAULT_REALM_ID, OR: [{ wikiSource: SOURCE }, { wikiSource: null }] },
    select: { wikiPageTitle: true },
  });
  const titles = new Set<string>();
  for (const { wikiPageTitle } of countries) {
    const title = wikiPageTitle === null ? null : canonicalizeTitle(wikiPageTitle)?.title;
    if (title) titles.add(title);
  }
  return titles;
}

function linkMeasures(
  pages: readonly Inbound[],
  hubs: ReadonlySet<string>
): Pick<HealthMetrics, "orphans" | "hubs"> {
  const hubPages = pages.filter((page) => hubs.has(page.title));
  return {
    orphans: pages.filter((page) => page.inbound === 0).length,
    hubs: {
      total: hubPages.length,
      fewerThanFive: hubPages.filter((page) => page.inbound < WEAK_HUB_LINKS).length,
      none: hubPages.filter((page) => page.inbound === 0).length,
    },
  };
}

async function tierCounts(): Promise<HealthMetrics["tiers"]> {
  const rows = await db.$queryRaw<Array<{ tier: string; n: number }>>`
    SELECT CASE WHEN t."commonCoreRatified" THEN 'common_core' ELSE t."baseTier" END AS tier,
           COUNT(*)::int AS n
    FROM lore_page_tiers t JOIN wiki_articles a ON a.id = t."articleId"
    WHERE a.source = ${SOURCE} AND a.namespace = 0
    GROUP BY 1`;
  const [missing] = await db.$queryRaw<Array<{ n: number }>>`
    SELECT COUNT(*)::int AS n FROM wiki_articles a
    WHERE a.source = ${SOURCE} AND a.namespace = 0
      AND NOT EXISTS (SELECT 1 FROM lore_page_tiers t WHERE t."articleId" = a.id)`;
  const count = (tier: string): number => rows.find((row) => row.tier === tier)?.n ?? 0;
  return {
    common_core: count("common_core"),
    canon: count("canon"),
    draft: count("draft"),
    future: count("future"),
    non_canon: count("non_canon"),
    unrecorded: missing?.n ?? 0,
  };
}

async function pendingCounts(): Promise<HealthMetrics["pending"]> {
  const [row] = await db.$queryRaw<Array<{ owner: number; steward: number }>>`
    SELECT COUNT(*) FILTER (WHERE COALESCE(cardinality(t."pendingAwaiting"), 0) > 0)::int AS owner,
           COUNT(*) FILTER (WHERE COALESCE(cardinality(t."pendingAwaiting"), 0) = 0)::int AS steward
    FROM lore_page_tiers t JOIN wiki_articles a ON a.id = t."articleId"
    WHERE a.source = ${SOURCE} AND a.namespace = 0
      AND (t."pendingBaseTier" IS NOT NULL OR t."pendingCommonCore" IS NOT NULL)`;
  return { owner: row?.owner ?? 0, steward: row?.steward ?? 0 };
}

/**
 * Titles linked from live main-namespace pages that have no page. A link row still unresolved to a page that exists
 * (a redirect, a page created since) is not red.
 */
async function redTitles(): Promise<HealthMetrics["redTitles"]> {
  return db.$queryRaw<HealthMetrics["redTitles"]>`
    SELECT COALESCE(l."targetTitle", l."targetSlug") AS title,
           COUNT(DISTINCT l."sourceArticleId")::int AS pages
    FROM wiki_links l JOIN wiki_articles s ON s.id = l."sourceArticleId"
    WHERE l."targetArticleId" IS NULL AND NOT l."isExternal"
      AND s.source = ${SOURCE} AND s.namespace = 0 AND s.status = 'PUBLISHED'
      AND NOT EXISTS (
        SELECT 1 FROM wiki_articles t
        WHERE t.source = ${SOURCE} AND t.title = COALESCE(l."targetTitle", l."targetSlug")
      )
    GROUP BY 1
    ORDER BY pages DESC, title
    LIMIT ${RED_TITLE_LIMIT}`;
}

export async function collectHealthMetrics(): Promise<HealthMetrics> {
  const [coverage, pages, hubs, tiers, pending, red] = await Promise.all([
    linkCoverage(),
    inboundCounts(),
    hubTitles(),
    tierCounts(),
    pendingCounts(),
    redTitles(),
  ]);
  return { linkCoverage: coverage, ...linkMeasures(pages, hubs), tiers, pending, redTitles: red };
}

async function main(): Promise<void> {
  const metrics = await collectHealthMetrics();
  console.log(
    process.argv.includes("--json") ? JSON.stringify(metrics, null, 2) : formatHealthReport(metrics)
  );
}

if (require.main === module) {
  main()
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => void db.$disconnect());
}
