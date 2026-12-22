/** @jest-environment node */
/**
 * The why-chain service (lore groundwork, Task 6): the shortest chain of prose links from a nation's main page to a
 * page, found by a level-synchronous backward search over a fake link graph. Redirects are resolved one hop and are
 * never chain nodes; links that only a template adds are not followed; cycles end; the depth cap is 6.
 */
interface Article {
  id: string;
  title: string;
  wikitext: string;
  namespace: number;
  redirectTargetSlug: string | null;
}
interface Link {
  from: string;
  to: string;
  isProse: boolean;
}
interface CountryRow {
  id: string;
  name: string;
  wikiPageTitle: string | null;
  realmId: string;
  wikiSource: string | null;
}

const store = {
  articles: [] as Article[],
  links: [] as Link[],
  countries: [] as CountryRow[],
  linkQueries: 0,
  /** The most ids or titles any one query bound. */
  widest: 0,
};

function byId(): Map<string, Article> {
  return new Map(store.articles.map((a) => [a.id, a]));
}

interface LinkWhere {
  isProse: boolean;
  targetArticleId: { in: string[] };
  sourceArticle: { namespace: number; redirectTargetSlug: null };
}
interface RedirectWhere {
  namespace: number;
  redirectTargetSlug: { in: string[] };
}

jest.mock("~/server/db", () => ({
  db: {
    country: {
      findMany: async () => store.countries,
    },
    wikiArticle: {
      findFirst: async ({ where }: { where: { title: string } }) =>
        store.articles.find((a) => a.title === where.title && a.namespace === 0) ?? null,
      findMany: async ({
        where,
        take = 1000,
      }: {
        where: { title?: { in: string[] } } & Partial<RedirectWhere>;
        take?: number;
      }) => {
        const wanted = where.title?.in ?? where.redirectTargetSlug?.in ?? [];
        store.widest = Math.max(store.widest, wanted.length);
        if (where.title) {
          return store.articles.filter(
            (a) => wanted.includes(a.title) && a.namespace === 0 && a.redirectTargetSlug === null
          );
        }
        const titles = new Set(wanted);
        return store.articles
          .filter(
            (a) =>
              a.namespace === where.namespace &&
              a.redirectTargetSlug !== null &&
              titles.has(a.redirectTargetSlug)
          )
          .slice(0, take);
      },
    },
    wikiLink: {
      // `take` as ~/server/db applies it: an unbounded read is cut at 1,000 rows
      findMany: async ({ where, take = 1000 }: { where: LinkWhere; take?: number }) => {
        store.linkQueries += 1;
        store.widest = Math.max(store.widest, where.targetArticleId.in.length);
        const articles = byId();
        const targets = new Set(where.targetArticleId.in);
        return store.links
          .filter((link) => {
            const source = articles.get(link.from)!;
            return (
              targets.has(link.to) &&
              (!where.isProse || link.isProse) &&
              source.namespace === where.sourceArticle.namespace &&
              source.redirectTargetSlug === where.sourceArticle.redirectTargetSlug
            );
          })
          .map((link) => ({
            targetArticleId: link.to,
            sourceArticle: { id: link.from, title: articles.get(link.from)!.title },
          }))
          .slice(0, take);
      },
    },
  },
}));

import { cachedWhyChain, whyChain } from "~/lib/wiki-os/services/why-chain-service";
import { DEFAULT_REALM_ID } from "~/lib/realms/realm-ids";

function page(title: string, extra: Partial<Article> = {}): void {
  store.articles.push({
    id: title,
    title,
    wikitext: "",
    namespace: 0,
    redirectTargetSlug: null,
    ...extra,
  });
}
function link(from: string, to: string, isProse = true): void {
  store.links.push({ from, to, isProse });
}
function country(id: string, name: string, wikiPageTitle: string | null): void {
  store.countries.push({
    id,
    name,
    wikiPageTitle,
    realmId: DEFAULT_REALM_ID,
    wikiSource: "ixwiki",
  });
}
const titles = (r: { chain: { title: string }[] | null }): string[] | null =>
  r.chain?.map((s) => s.title) ?? null;

beforeEach(() => {
  store.articles = [];
  store.links = [];
  store.countries = [];
  store.linkQueries = 0;
  store.widest = 0;
  country("c-urcea", "Urcea", "Urcea");
  page("Urcea");
});

describe("whyChain", () => {
  it("finds hub, culture page, festival, page", async () => {
    page("Culture of Urcea");
    page("Saffron Festival");
    page("Saffron Cake");
    link("Urcea", "Culture of Urcea");
    link("Culture of Urcea", "Saffron Festival");
    link("Saffron Festival", "Saffron Cake");
    const result = await whyChain("Saffron Cake");
    expect(titles(result)).toEqual([
      "Urcea",
      "Culture of Urcea",
      "Saffron Festival",
      "Saffron Cake",
    ]);
    expect(result.isHub).toBe(false);
    expect(result.articleId).toBe("Saffron Cake");
  });

  it("finds the hub among more than 1,000 links into one page", async () => {
    page("English language");
    for (let i = 0; i < 1_200; i += 1) {
      page(`Page ${i}`);
      link(`Page ${i}`, "English language");
    }
    link("Urcea", "English language");
    expect(titles(await whyChain("English language"))).toEqual(["Urcea", "English language"]);
  });

  it("steps through a redirect to its target (Review Focus 4)", async () => {
    page("Occidental world");
    page("Occident", { redirectTargetSlug: "Occidental world" });
    link("Urcea", "Occident");
    // The redirect's own #REDIRECT link is not a chain edge.
    link("Occident", "Occidental world");
    const result = await whyChain("Occidental world");
    expect(titles(result)).toEqual(["Urcea", "Occidental world"]);
  });

  it("does not chain through a redirect page's own link", async () => {
    page("Elsewhere");
    page("Alias", { redirectTargetSlug: "Elsewhere" });
    link("Alias", "Elsewhere");
    const result = await whyChain("Elsewhere");
    expect(result.chain).toBeNull();
  });

  it("resolves a requested redirect page to its target", async () => {
    page("Occidental world");
    page("Occident", { redirectTargetSlug: "Occidental world" });
    link("Urcea", "Occidental world");
    const result = await whyChain("Occident");
    expect(result.articleId).toBe("Occidental world");
    expect(titles(result)).toEqual(["Urcea", "Occidental world"]);
  });

  it("terminates on a link cycle (Review Focus 5)", async () => {
    page("A");
    page("B");
    link("A", "B");
    link("B", "A");
    const result = await whyChain("A");
    expect(result.chain).toBeNull();
    expect(result.isHub).toBe(false);
    expect(store.linkQueries).toBeLessThanOrEqual(6);
  });

  it("finds a chain that runs through a cycle", async () => {
    page("A");
    page("B");
    link("Urcea", "A");
    link("A", "B");
    link("B", "A");
    expect(titles(await whyChain("B"))).toEqual(["Urcea", "A", "B"]);
  });

  it("gives a hub isHub true and no chain (Review Focus 5)", async () => {
    page("Culture of Urcea");
    link("Culture of Urcea", "Urcea");
    link("Urcea", "Culture of Urcea");
    const result = await whyChain("Urcea");
    expect(result.isHub).toBe(true);
    expect(result.chain).toBeNull();
    expect(result.nations).toEqual([{ id: "c-urcea", name: "Urcea" }]);
    expect(store.linkQueries).toBe(0);
  });

  it("does not follow a link only a template adds", async () => {
    page("Navbox Child");
    link("Urcea", "Navbox Child", false);
    expect((await whyChain("Navbox Child")).chain).toBeNull();
  });

  it("ignores a source outside the main namespace", async () => {
    page("Talk:Urcea", { namespace: 1 });
    page("Child");
    link("Talk:Urcea", "Child");
    expect((await whyChain("Child")).chain).toBeNull();
  });

  it("finds a chain of 6 links and not one of 7", async () => {
    const names = ["Urcea", "P1", "P2", "P3", "P4", "P5", "P6", "P7"];
    names.slice(1).forEach((name) => page(name));
    names.slice(1).forEach((name, i) => link(names[i]!, name));
    expect(titles(await whyChain("P6"))).toEqual(names.slice(0, 7));
    expect((await whyChain("P7")).chain).toBeNull();
  });

  it("prefers a hub of the page's own nation over a nearer foreign hub", async () => {
    country("c-aurelia", "Aurelia", "Aurelia");
    page("Aurelia");
    page("Hub Road");
    page("Shared Page", { wikitext: "[[Category:Urcea]]" });
    link("Aurelia", "Shared Page");
    link("Urcea", "Hub Road");
    link("Hub Road", "Shared Page");
    const result = await whyChain("Shared Page");
    expect(titles(result)).toEqual(["Urcea", "Hub Road", "Shared Page"]);
    expect(result.nations).toEqual([{ id: "c-urcea", name: "Urcea" }]);
    // The nearer foreign hub does not end the search: the own-nation hub is found on level 2.
    expect(store.linkQueries).toBe(2);
  });

  it("stops at the first level that reaches a hub of the page's own nation", async () => {
    page("Child", { wikitext: "[[Category:Urcea]]" });
    page("Deep");
    link("Urcea", "Child");
    link("Deep", "Urcea");
    expect(titles(await whyChain("Child"))).toEqual(["Urcea", "Child"]);
    expect(store.linkQueries).toBe(1);
  });

  it("stops at the first hub when the page has no nation", async () => {
    country("c-aurelia", "Aurelia", "Aurelia");
    page("Aurelia");
    page("Middle");
    page("Plain");
    link("Aurelia", "Plain");
    link("Middle", "Aurelia");
    expect(titles(await whyChain("Plain"))).toEqual(["Aurelia", "Plain"]);
    expect(store.linkQueries).toBe(1);
  });

  it("stops at the first hub when the page's own nation has no hub page", async () => {
    country("c-nohub", "Nohub", null);
    country("c-aurelia", "Aurelia", "Aurelia");
    page("Aurelia");
    page("Plain", { wikitext: "[[Category:Nohub]]" });
    link("Aurelia", "Plain");
    expect(titles(await whyChain("Plain"))).toEqual(["Aurelia", "Plain"]);
    expect(store.linkQueries).toBe(1);
  });

  it("keeps searching for an own-nation hub that never appears, until nothing is left", async () => {
    country("c-aurelia", "Aurelia", "Aurelia");
    page("Aurelia");
    page("Plain", { wikitext: "[[Category:Urcea]]" });
    link("Aurelia", "Plain");
    expect(titles(await whyChain("Plain"))).toEqual(["Aurelia", "Plain"]);
    expect(store.linkQueries).toBe(2);
  });

  it("splits a wide frontier into queries of at most 2000 ids", async () => {
    page("Target");
    for (let i = 0; i < 2100; i += 1) {
      page(`Fan ${i}`);
      link(`Fan ${i}`, "Target");
    }
    link("Urcea", "Fan 2099");
    expect(titles(await whyChain("Target"))).toEqual(["Urcea", "Fan 2099", "Target"]);
    expect(store.linkQueries).toBe(3);
    expect(store.widest).toBeLessThanOrEqual(2000);
  });

  it("gives up with no chain once a search has touched more than 50000 articles", async () => {
    page("Target");
    for (let i = 0; i < 50_001; i += 1) {
      page(`Fan ${i}`);
      link(`Fan ${i}`, "Target");
    }
    link("Urcea", "Fan 0");
    const result = await whyChain("Target");
    expect(result.chain).toBeNull();
    expect(result.articleId).toBe("Target");
    expect(store.linkQueries).toBe(1);
  });

  it("reports a missing page without a chain", async () => {
    expect(await whyChain("Nowhere")).toEqual({
      articleId: null,
      isHub: false,
      nations: [],
      chain: null,
    });
  });
});

describe("cachedWhyChain", () => {
  it("runs one search for repeated and concurrent reads of a page, keyed by its canonical title, until the TTL passes", async () => {
    page("Culture of Urcea");
    link("Urcea", "Culture of Urcea");
    const clock = jest.spyOn(Date, "now");
    clock.mockReturnValue(10_000_000);

    const [a, b] = await Promise.all([
      cachedWhyChain("Culture of Urcea"),
      cachedWhyChain("Culture_of_Urcea"),
    ]);
    const queries = store.linkQueries;
    expect(titles(a)).toEqual(["Urcea", "Culture of Urcea"]);
    expect(b).toBe(a);
    expect(queries).toBeGreaterThan(0);

    await cachedWhyChain("Culture of Urcea");
    expect(store.linkQueries).toBe(queries);

    clock.mockReturnValue(10_000_000 + 60_001);
    await cachedWhyChain("Culture of Urcea");
    expect(store.linkQueries).toBe(queries * 2);
    clock.mockRestore();
  });
});
