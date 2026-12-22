/** @jest-environment node */
// `jest` is deliberately NOT imported from "@jest/globals": the hoisted jest.mock() factories rely on the ambient global.
//
// Plan 418, 411: IxWiki's category lists, counts, subcategories, and autocomplete come from PostgreSQL
// (published members only, hidden categories left out of every list, never
// a MediaWiki fallback).
jest.mock("~/server/db", () => ({
  __esModule: true,
  db: {
    wikiCategory: { findMany: jest.fn() },
    $queryRaw: jest.fn(),
  },
  isDatabaseReadOnly: true,
}));

import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { createCallerFactory } from "~/server/api/trpc";
import { wikiosCategoriesRouter } from "~/server/api/routers/wikios/categories";
import { createMockRouterContext } from "~/tests/helpers/router-context";
import { db } from "~/server/db";
import { type FetchGuard, installFetchGuard } from "~/tests/helpers/fetch-guard";

const mocked = db as unknown as {
  wikiCategory: { findMany: jest.Mock };
  $queryRaw: jest.Mock;
};

const ctx = () => createMockRouterContext({ auth: null, user: null }) as never;
const categories = () => createCallerFactory(wikiosCategoriesRouter)(ctx());

/** The raw queries by kind: the member counts (a `count(*)` grouping) and the member titles. */
let counts: Array<Record<string, unknown>>;
let titles: string[];
const sqlOf = (call: unknown[]) => (call[0] as TemplateStringsArray).join("?");

let guard: FetchGuard;
beforeEach(() => {
  jest.clearAllMocks();
  guard = installFetchGuard();
  counts = [];
  titles = [];
  mocked.wikiCategory.findMany.mockResolvedValue([]);
  mocked.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) =>
    strings.join("?").includes("count(*)") ? counts : titles.map((title) => ({ title }))
  );
});
afterEach(() => guard.restore());

const countRow = (name: string, pages: number, subcats: number, files: number) => ({
  slug: name.toLowerCase().replace(/ /g, "_"),
  name,
  pages: BigInt(pages),
  subcats: BigInt(subcats),
  files: BigInt(files),
});

describe("searchCategories for IxWiki", () => {
  it("lists categories with their page, subcategory and file counts, never asking MediaWiki", async () => {
    mocked.wikiCategory.findMany.mockResolvedValue([{ name: "Countries" }, { name: "Maps" }]);
    counts = [countRow("Countries", 30, 4, 0), countRow("Maps", 1, 0, 12)];

    const result = await categories().searchCategories({ query: "C", wiki: "ixwiki" });

    expect(result).toEqual([
      { name: "Countries", title: "Category:Countries", size: 34, pages: 30, files: 0, subcats: 4 },
      { name: "Maps", title: "Category:Maps", size: 13, pages: 1, files: 12, subcats: 0 },
    ]);
    expect(guard.calls()).toEqual([]);
  });
  it("counts published members only", async () => {
    mocked.wikiCategory.findMany.mockResolvedValue([{ name: "Countries" }]);

    await categories().searchCategories({ query: "C", wiki: "ixwiki" });

    expect(sqlOf(mocked.$queryRaw.mock.calls[0]!)).toContain(`a."status" = 'PUBLISHED'`);
  });
});
describe("getSubcategories for IxWiki", () => {
  it("lists the namespace-14 members of the category without the Category: prefix", async () => {
    titles = ["Category:Provinces", "Category:Cities"];

    const result = await categories().getSubcategories({ category: "Countries", wiki: "ixwiki" });

    expect(result).toEqual(["Provinces", "Cities"]);
    expect(JSON.stringify(mocked.$queryRaw.mock.calls[0])).toContain(`a.\\"namespace\\" = 14`);
    expect(guard.calls()).toEqual([]);
  });
});

describe("autocompleteCategories for IxWiki", () => {
  it("completes a prefix from the categories that are not hidden, never asking MediaWiki", async () => {
    mocked.wikiCategory.findMany.mockResolvedValue([{ name: "Countries" }, { name: "Cities" }]);

    expect(await categories().autocompleteCategories({ prefix: "C_o", wiki: "ixwiki" })).toEqual([
      "Countries",
      "Cities",
    ]);
    expect(mocked.wikiCategory.findMany.mock.calls[0]?.[0].where).toEqual({
      hidden: false,
      name: { startsWith: "C o", mode: "insensitive" },
    });
    expect(guard.calls()).toEqual([]);
  });
});

describe("a sister wiki's categories (iiwiki) are still read from that wiki", () => {
  const host = (url: URL) => expect(url.hostname).toBe("iiwiki.com");

  it("searchCategories", async () => {
    guard.restore();
    guard = installFetchGuard((url) => {
      host(url);
      expect(url.searchParams.get("list")).toBe("allcategories");
      return {
        query: { allcategories: [{ "*": "Elmerian", size: 3, pages: 2, files: 1, subcats: 0 }] },
      };
    });

    expect(await categories().searchCategories({ query: "Elm", wiki: "iiwiki" })).toEqual([
      { name: "Elmerian", title: "Category:Elmerian", size: 3, pages: 2, files: 1, subcats: 0 },
    ]);
    expect(mocked.wikiCategory.findMany).not.toHaveBeenCalled();
  });

  it("getCategoryTotalCounts", async () => {
    guard.restore();
    guard = installFetchGuard((url) => {
      host(url);
      return {
        query: { pages: { 1: { title: "Category:Elmerian", categoryinfo: { files: 9 } } } },
      };
    });

    expect(
      await categories().getCategoryTotalCounts({ categories: ["Elmerian"], wiki: "iiwiki" })
    ).toEqual({ Elmerian: 9 });
    expect(mocked.$queryRaw).not.toHaveBeenCalled();
  });
});

describe("getCategories counts files, not every member", () => {
  it("IxWiki: one SQL query lists the categories that hold files, most files first", async () => {
    counts = [countRow("Maps", 1, 0, 12), countRow("Flag_images", 0, 0, 7)];

    const result = await categories().getCategories({ wiki: "ixwiki", limit: 10 });

    expect(result).toEqual([
      { name: "Maps", fileCount: 12 },
      { name: "Flag images", fileCount: 7 },
    ]);
    expect(mocked.wikiCategory.findMany).not.toHaveBeenCalled();
    expect(mocked.$queryRaw).toHaveBeenCalledTimes(1);
    const call = mocked.$queryRaw.mock.calls[0]!;
    const sql = sqlOf(call);
    expect(sql).toContain(`a."namespace" = 6`);
    expect(sql).toContain(`a."source" = 'ixwiki'`);
    expect(sql).toContain(`a."status" = 'PUBLISHED'`);
    expect(sql).toContain("HAVING");
    expect(sql).toContain(`ORDER BY "files" DESC`);
    expect(call[1]).toBe(10);
    expect(guard.calls()).toEqual([]);
  });
});

describe("hidden categories", () => {
  const findMany = jest.mocked(db.wikiCategory.findMany);

  const caller = () =>
    createCallerFactory(wikiosCategoriesRouter)(
      createMockRouterContext({ auth: null, user: null }) as never
    );

  const category = (name: string) =>
    ({ name, slug: name.toLowerCase(), _count: { members: 3, children: 0 } }) as never;

  beforeEach(() => {
    jest.mocked(db.$queryRaw).mockResolvedValue([] as never);
    jest.clearAllMocks();
  });

  describe("category lists leave out hidden categories (plan 406)", () => {
    it("the category search", async () => {
      findMany.mockResolvedValue([category("Countries")]);

      await caller().searchCategories({ query: "Count", wiki: "ixwiki" });

      expect(findMany.mock.calls[0]?.[0]?.where).toMatchObject({ hidden: false });
    });

    it("the category search browsing from a letter", async () => {
      findMany.mockResolvedValue([category("Countries")]);

      await caller().searchCategories({ from: "C", wiki: "ixwiki" });

      expect(findMany.mock.calls[0]?.[0]?.where).toMatchObject({ hidden: false });
    });

    it("the biggest categories", async () => {
      await caller().getCategories({ wiki: "ixwiki", limit: 10 });

      // One SQL query: hidden categories are left out in its WHERE clause.
      expect(findMany).not.toHaveBeenCalled();
      const query = jest.mocked(db.$queryRaw).mock.calls[0]?.[0] as unknown as TemplateStringsArray;
      expect(query.join("?")).toContain('c."hidden" = false');
    });
  });
});
