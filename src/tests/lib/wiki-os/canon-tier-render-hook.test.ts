/** @jest-environment node */
/**
 * The render hook (lore groundwork, Task 4): a render that stored what MediaWiki reported then asks the canon tier
 * service to read the page's newest revision; a failure there is logged and never costs the page its render.
 */
const mockEvaluateTier = jest.fn();
jest.mock("~/lib/wiki-os/services/canon-tier-service", () => ({
  evaluateTier: (...a: unknown[]) => mockEvaluateTier(...a),
}));
jest.mock("~/lib/wiki-os/core/link-graph-service", () => ({
  LinkGraphService: {
    replaceLinks: async () => undefined,
    repointRedLinks: async () => undefined,
  },
}));
jest.mock("~/server/db", () => {
  const tx = { wikiArticle: { update: async () => ({}) } };
  return {
    db: {
      wikiArticle: {
        findUnique: async () => ({
          title: "Festival",
          source: "ixwiki",
          status: "PUBLISHED",
          wikitext: "{{WIP}} Text",
          contentHtml: null,
          revisions: [{ byteSize: 12, textDeleted: false }],
          renderedView: null,
        }),
        updateMany: async () => ({ count: 1 }),
      },
      $transaction: async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx),
    },
  };
});
jest.mock("~/lib/wiki-os/adapters/mediawiki/parsoid", () => ({
  renderArticleViaMediaWiki: async () => ({
    html: '<div class="mw-parser-output"><p>Text</p></div>',
    metadata: {
      links: [],
      templates: null,
      images: null,
      categories: null,
      displayTitle: null,
      properties: { notoc: "" },
    },
  }),
}));

import { renderArticle } from "~/lib/wiki-os/services/render-service";

describe("render hook", () => {
  it("evaluates the canon tier of a page after its metadata is stored", async () => {
    mockEvaluateTier.mockResolvedValueOnce("recorded");
    await expect(renderArticle("art-1")).resolves.toEqual({ ok: true });
    expect(mockEvaluateTier).toHaveBeenCalledWith("art-1");
  });

  it("keeps the render when the tier service fails", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    mockEvaluateTier.mockRejectedValueOnce(new Error("tier down"));
    await expect(renderArticle("art-2")).resolves.toEqual({ ok: true });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("canon tier"), expect.any(Error));
    warn.mockRestore();
  });
});
