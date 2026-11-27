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

const SOURCE = "ixwiki";
const MAX_DEPTH = 6;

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

/** One level: the prose links into the frontier, as edges from new main-namespace articles. */
async function edgesInto(frontier: ReadonlyMap<string, string>): Promise<Edge[]> {
  const idByTitle = new Map([...frontier].map(([id, title]) => [title, id]));
  const rows = await db.wikiLink.findMany({
    where: {
      isProse: true,
      sourceArticle: {
        source: SOURCE,
        namespace: 0,
        status: "PUBLISHED",
        redirectTargetSlug: null,
      },
      OR: [
        { targetArticleId: { in: [...frontier.keys()] } },
        {
          targetArticle: {
            source: SOURCE,
            redirectTargetSlug: { in: [...idByTitle.keys()] },
          },
        },
      ],
    },
    select: {
      targetArticleId: true,
      targetArticle: { select: { redirectTargetSlug: true } },
      sourceArticle: { select: { id: true, title: true } },
    },
  });
  const edges: Edge[] = [];
  for (const row of rows) {
    const redirect = row.targetArticleId !== null ? row.targetArticle?.redirectTargetSlug : null;
    const frontierId = redirect == null ? row.targetArticleId : idByTitle.get(redirect);
    if (frontierId != null && frontier.has(frontierId)) {
      edges.push({ source: row.sourceArticle, frontierId });
    }
  }
  return edges.sort((a, b) => a.source.title.localeCompare(b.source.title));
}

interface Reach {
  /** For each article reached, the next article on its way to the page. */
  parent: Map<string, string>;
  titles: Map<string, string>;
}

/** The backward search; every article reached is in `parent`, with the step it takes toward the page. */
async function searchBackward(page: Node): Promise<Reach> {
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
    frontier = next;
  }
  return { parent, titles };
}

function pathFrom(hubId: string, pageId: string, parent: ReadonlyMap<string, string>): string[] {
  const path = [hubId];
  for (let id = hubId; id !== pageId; ) {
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

// ponytail: no cache. If p95 passes 150 ms, key one on the page and drop it when the page's or a hub's links change on render.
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
  const reach = await searchBackward(page);
  return {
    articleId: page.id,
    isHub: false,
    nations,
    chain: chainOf(page, reach, hubs, nationIds),
  };
}
