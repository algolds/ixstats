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
};

interface LinkWhere {
  isProse: boolean;
  sourceArticle: { namespace: number; redirectTargetSlug: null };
  OR: [
    { targetArticleId: { in: string[] } },
    { targetArticle: { redirectTargetSlug: { in: string[] } } },
  ];
}

jest.mock("~/server/db", () => ({
  db: {
    country: {
      findMany: async () => store.countries,
    },
    wikiArticle: {
      findFirst: async ({ where }: { where: { title: string } }) =>
        store.articles.find((a) => a.title === where.title && a.namespace === 0) ?? null,
      findMany: async ({ where }: { where: { title: { in: string[] } } }) =>
        store.articles.filter(
          (a) =>
            where.title.in.includes(a.title) && a.namespace === 0 && a.redirectTargetSlug === null
        ),
    },
    wikiLink: {
      findMany: async ({ where }: { where: LinkWhere }) => {
        store.linkQueries += 1;
        const [byId, byRedirect] = where.OR;
        const byKey = (id: string): Article => store.articles.find((a) => a.id === id)!;
        return store.links
          .filter((link) => {
            const source = byKey(link.from);
            const target = byKey(link.to);
            if (where.isProse && !link.isProse) return false;
            if (source.namespace !== where.sourceArticle.namespace) return false;
            if (source.redirectTargetSlug !== where.sourceArticle.redirectTargetSlug) return false;
            return (
              byId.targetArticleId.in.includes(target.id) ||
              (target.redirectTargetSlug !== null &&
                byRedirect.targetArticle.redirectTargetSlug.in.includes(target.redirectTargetSlug))
            );
          })
          .map((link) => ({
            targetArticleId: link.to,
            targetArticle: { redirectTargetSlug: byKey(link.to).redirectTargetSlug },
            sourceArticle: { id: link.from, title: byKey(link.from).title },
          }));
      },
    },
  },
}));

import { whyChain } from "~/lib/wiki-os/services/why-chain-service";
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
