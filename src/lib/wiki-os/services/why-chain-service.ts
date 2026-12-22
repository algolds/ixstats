/**
 * why-chain-service.ts: the why-chain of an IxWiki page, the shortest chain of prose links from a nation's main page
 * (a hub) to the page, so a reader sees how it connects (hub, Culture of X, Festival, the page)
 * (docs/superpowers/specs/2026-11-20-lore-groundwork-design.md, "Why-chains").
 *
 * The search runs backward from the page, one query per level, at most `MAX_DEPTH` levels. An edge counts when it is a
 * prose link written in a main-namespace article that is not itself a redirect, and its target is the frontier article
 * or a redirect to it (one hop). Redirect articles are therefore never chain nodes, and a redirect's own `#REDIRECT`
 * link is never an edge. A visited set ends cycles. Hubs are the default-realm countries' main pages.
 */
import { db } from "~/server/db";
import { DEFAULT_REALM_ID } from "~/lib/realms/realm-ids";
import { nationsOf } from "~/lib/lore/page-nations";
import { pickChain, type FoundChain } from "~/lib/lore/why-chain";
import { canonicalizeTitle } from "~/lib/wiki-os/core/title";
import { ttlSingleFlight } from "~/lib/wiki-os/services/ttl-single-flight";

const SOURCE = "ixwiki";
const MAX_DEPTH = 6;
/** Ids bound in one query: well inside PostgreSQL's bind-parameter limit. */
const CHUNK = 2_000;
const MAX_VISITED = 50_000;
/**
 * Rows one query may read, set explicitly because `~/server/db` cuts an unbounded findMany at 1,000: the most linked
 * page has over 16,000 links into it, and a cut read could lose the shortest chain.
 */
const MAX_ROWS = 100_000;

export interface WhyChainResult {
  articleId: string | null;
  isHub: boolean;
  nations: { id: string; name: string }[];
  /** The hub first and the page last; null when the page is a hub or no hub reaches it within the cap. */
  chain: { title: string }[] | null;
}

interface Hub {
  nationId: string;
  title: string;
}

interface Node {
  id: string;
  title: string;
}

interface Country {
  id: string;
  name: string;
  wikiPageTitle: string | null;
}

const NOT_FOUND: WhyChainResult = { articleId: null, isHub: false, nations: [], chain: null };

function compare(a: string, b: string): number {
  return Number(a > b) - Number(a < b);
}

function canonical(raw: string): string | null {
  return canonicalizeTitle(raw)?.title ?? null;
}

async function defaultRealmCountries(): Promise<Country[]> {
  return db.country.findMany({
    where: { realmId: DEFAULT_REALM_ID, OR: [{ wikiSource: SOURCE }, { wikiSource: null }] },
    select: { id: true, name: true, wikiPageTitle: true },
  });
}

/** The page asked for: a redirect resolves to its target; null when there is no live main-namespace page. */
async function resolvePage(title: string): Promise<(Node & { wikitext: string }) | null> {
  const wanted = canonical(title);
  if (wanted === null) return null;
  const live = { source: SOURCE, namespace: 0, status: "PUBLISHED" };
  const select = { id: true, title: true, wikitext: true, redirectTargetSlug: true };
  const article = await db.wikiArticle.findFirst({ where: { ...live, title: wanted }, select });
  if (article?.redirectTargetSlug == null) return article;
  const target = canonical(article.redirectTargetSlug);
  if (target === null) return null;
  const resolved = await db.wikiArticle.findFirst({ where: { ...live, title: target }, select });
  return resolved?.redirectTargetSlug === null ? resolved : null;
}

/** Hub article id to its nation, for the countries whose main page exists as a live, non-redirect article. */
async function loadHubs(countries: readonly Country[]): Promise<Map<string, Hub>> {
  const byTitle = new Map<string, string>();
  for (const country of countries) {
    const hubTitle = country.wikiPageTitle === null ? null : canonical(country.wikiPageTitle);
    if (hubTitle !== null && !byTitle.has(hubTitle)) byTitle.set(hubTitle, country.id);
  }
  const rows = await db.wikiArticle.findMany({
    where: {
      source: SOURCE,
      namespace: 0,
      status: "PUBLISHED",
      redirectTargetSlug: null,
      title: { in: [...byTitle.keys()] },
    },
    select: { id: true, title: true },
  });
  const hubs = new Map<string, Hub>();
  for (const row of rows) {
    const nationId = byTitle.get(row.title);
    if (nationId !== undefined) hubs.set(row.id, { nationId, title: row.title });
  }
  return hubs;
}

interface Edge {
  source: Node;
  /** The id of the frontier article the link reaches, directly or through a redirect. */
  frontierId: string;
}

function chunked<T>(items: readonly T[]): T[][] {
  const chunks: T[][] = [];
  for (let at = 0; at < items.length; at += CHUNK) chunks.push(items.slice(at, at + CHUNK));
  return chunks;
}

/**
 * The redirects into the frontier, as redirect article id to the frontier article id it redirects to. A separate
 * step so the link query below is a plain `targetArticleId IN (...)` that the index serves. `redirectTargetSlug`
 * holds the target's canonical title, the form `title` has (every write path stores `canonicalizeTitle(...).title`).
 */
async function redirectsInto(frontier: ReadonlyMap<string, string>): Promise<Map<string, string>> {
  const idByTitle = new Map([...frontier].map(([id, title]) => [title, id]));
  const redirects = new Map<string, string>();
  for (const titles of chunked([...idByTitle.keys()])) {
    const rows = await db.wikiArticle.findMany({
      where: {
        source: SOURCE,
        namespace: 0,
        status: "PUBLISHED",
        redirectTargetSlug: { in: titles },
      },
      select: { id: true, redirectTargetSlug: true },
      take: MAX_ROWS,
    });
    for (const row of rows) {
      const frontierId =
        row.redirectTargetSlug === null ? undefined : idByTitle.get(row.redirectTargetSlug);
      if (frontierId !== undefined) redirects.set(row.id, frontierId);
    }
  }
  return redirects;
}

/** One level: the prose links into the frontier, as edges from main-namespace articles, in a fixed order. */
async function edgesInto(frontier: ReadonlyMap<string, string>): Promise<Edge[]> {
  const toFrontier = await redirectsInto(frontier);
  for (const id of frontier.keys()) toFrontier.set(id, id);
  const edges: Edge[] = [];
  for (const targets of chunked([...toFrontier.keys()])) {
    const rows = await db.wikiLink.findMany({
      where: {
        isProse: true,
        targetArticleId: { in: targets },
        sourceArticle: {
          source: SOURCE,
          namespace: 0,
          status: "PUBLISHED",
          redirectTargetSlug: null,
        },
      },
      select: { targetArticleId: true, sourceArticle: { select: { id: true, title: true } } },
      take: MAX_ROWS,
    });
    for (const row of rows) {
      const frontierId =
        row.targetArticleId === null ? undefined : toFrontier.get(row.targetArticleId);
      if (frontierId !== undefined) edges.push({ source: row.sourceArticle, frontierId });
    }
  }
  return edges.sort(
    (a, b) =>
      compare(a.source.title, b.source.title) ||
      compare(a.source.id, b.source.id) ||
      compare(a.frontierId, b.frontierId)
  );
}

interface Reach {
  /** For each article reached, the next article on its way to the page. */
  parent: Map<string, string>;
  titles: Map<string, string>;
}

/**
 * Whether the levels searched so far settle the answer. Search is breadth first, so the first level to reach a hub of
 * the page's own nations holds the shortest such path, and own nations outrank everything; a page with no reachable
 * own-nation hub is settled by the first level that reaches any hub (that level is finished, so ties among its hubs
 * still go by title).
 */
function settled(
  reached: Iterable<string>,
  hubs: ReadonlyMap<string, Hub>,
  pageNations: ReadonlySet<string>
): boolean {
  const own = [...hubs.values()].some((hub) => pageNations.has(hub.nationId));
  for (const id of reached) {
    const hub = hubs.get(id);
    if (hub !== undefined && (!own || pageNations.has(hub.nationId))) return true;
  }
  return false;
}

/**
 * The backward search; every article reached is in `parent`, with the step it takes toward the page. Null when the
 * search reached more than `MAX_VISITED` articles.
 */
async function searchBackward(
  page: Node,
  hubs: ReadonlyMap<string, Hub>,
  pageNations: ReadonlySet<string>
): Promise<Reach | null> {
  const parent = new Map<string, string>();
  const titles = new Map([[page.id, page.title]]);
  const visited = new Set([page.id]);
  let frontier = new Map([[page.id, page.title]]);
  for (let depth = 0; depth < MAX_DEPTH && frontier.size > 0; depth += 1) {
    const next = new Map<string, string>();
    for (const { source, frontierId } of await edgesInto(frontier)) {
      if (visited.has(source.id)) continue;
      visited.add(source.id);
      parent.set(source.id, frontierId);
      titles.set(source.id, source.title);
      next.set(source.id, source.title);
    }
    // ponytail: a hard ceiling on the articles one search may touch; a page that reaches this many has nothing a short chain would tell.
    if (visited.size > MAX_VISITED) return null;
    if (settled(next.keys(), hubs, pageNations)) break;
    frontier = next;
  }
  return { parent, titles };
}

function pathFrom(hubId: string, pageId: string, parent: ReadonlyMap<string, string>): string[] {
  const path = [hubId];
  for (let id = hubId; id !== pageId;) {
    id = parent.get(id) ?? pageId;
    path.push(id);
  }
  return path;
}

function chainOf(
  page: Node,
  reach: Reach,
  hubs: ReadonlyMap<string, Hub>,
  pageNations: ReadonlySet<string>
): { title: string }[] | null {
  const found: FoundChain[] = [];
  for (const [hubId, hub] of hubs) {
    if (!reach.parent.has(hubId)) continue;
    found.push({
      hubId,
      hubNation: hub.nationId,
      hubTitle: hub.title,
      path: pathFrom(hubId, page.id, reach.parent),
    });
  }
  const ids = pickChain(found, pageNations);
  return ids === null ? null : ids.map((id) => ({ title: reach.titles.get(id) ?? "" }));
}

export async function whyChain(title: string): Promise<WhyChainResult> {
  const page = await resolvePage(title);
  if (page === null) return NOT_FOUND;
  const countries = await defaultRealmCountries();
  const nationIds = new Set(nationsOf(page.wikitext, page.title, countries));
  const nations = countries
    .filter((country) => nationIds.has(country.id))
    .map(({ id, name }) => ({ id, name }));
  const hubs = await loadHubs(countries);
  if (hubs.has(page.id)) return { articleId: page.id, isHub: true, nations, chain: null };
  const reach = await searchBackward(page, hubs, nationIds);
  return {
    articleId: page.id,
    isHub: false,
    nations,
    chain: reach === null ? null : chainOf(page, reach, hubs, nationIds),
  };
}

const CHAIN_TTL_MS = 60_000;
const CHAIN_CACHE_ENTRIES = 500;

/**
 * `whyChain` for the reader's page view, which is public: kept 60 s per page and shared by concurrent calls, so a
 * burst of views (or a crawler) runs one search per page a minute. Keyed by the canonical title.
 * ponytail: per process and never invalidated, so a render or a link edit shows up within a minute, and two
 * processes may each hold a copy. If that staleness matters, drop an entry when the page's or a hub's links change on
 * render, or move the cache to Redis. The tier is not cached (`lore-context-service`), so accept and reject show at once.
 */
export const cachedWhyChain: (title: string) => Promise<WhyChainResult> = (() => {
  const cached = ttlSingleFlight(whyChain, {
    ttlMs: CHAIN_TTL_MS,
    maxEntries: CHAIN_CACHE_ENTRIES,
  });
  return (title) => cached(canonical(title) ?? title.trim());
})();
