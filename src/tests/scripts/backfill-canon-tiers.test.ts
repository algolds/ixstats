/** @jest-environment node */
/** The grandfather backfill records what each page's newest revision declares as the page's remembered declaration. */
const created: Array<Record<string, unknown>> = [];

jest.mock("~/lib/wiki-os/services/canon-tier-service", () => ({
  templateResolver: async () => (name: string) => name,
}));
jest.mock("~/server/db", () => {
  const articles = [
    { id: "a1", revisions: [{ id: "r1", wikitext: "{{WIP}} text" }] },
    { id: "a2", revisions: [{ id: "r2", wikitext: "[[Category:Common Core]] text" }] },
    { id: "a3", revisions: [] },
  ];
  const fake = {
    wikiArticle: {
      findMany: async ({ where }: { where: { id: { gt: string } } }) =>
        articles.filter((article) => article.id > where.id.gt),
    },
    lorePageTier: {
      findMany: async () => [],
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        created.push(...data);
        return { count: data.length };
      },
    },
    loreTierEvent: { createMany: async () => ({ count: 0 }) },
    $transaction: (cb: (tx: unknown) => Promise<unknown>) => cb(fake),
  };
  return { db: fake };
});

import { grandfather } from "../../../scripts/wiki-os/backfill-canon-tiers";

describe("grandfather", () => {
  it("sets the remembered declaration to what the newest revision declares", async () => {
    const counts = await grandfather(false);

    expect(counts).toMatchObject({ draft: 1, canon: 1, commonCorePending: 1, noRevision: 1 });
    expect(created).toEqual([
      expect.objectContaining({
        articleId: "a1",
        baseTier: "draft",
        lastRevisionId: "r1",
        lastDeclaredBase: "draft",
        lastDeclaredCommonCore: false,
      }),
      expect.objectContaining({
        articleId: "a2",
        baseTier: "canon",
        pendingCommonCore: "add",
        lastDeclaredBase: "canon",
        lastDeclaredCommonCore: true,
      }),
    ]);
  });
});
