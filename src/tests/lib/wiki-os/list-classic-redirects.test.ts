/** @jest-environment node */
// `jest` is deliberately NOT imported from "@jest/globals": the hoisted jest.mock() factories rely on the ambient global.
/** The redirect backfill reads classic's redirect list one page at a time, following `continue` to the end. */
jest.mock("~/server/db", () => ({ db: {}, isDatabaseReadOnly: true }));
jest.mock("~/lib/wiki-os/services/inbound-mediawiki", () => ({
  __esModule: true,
  ...jest.requireActual("~/lib/wiki-os/services/inbound-mediawiki"),
  fetchRedirectTitlesPage: jest.fn(),
}));

import { fetchRedirectTitlesPage } from "~/lib/wiki-os/services/inbound-mediawiki";
import { listClassicRedirects } from "~/lib/wiki-os/services/inbound-revision-sync";

describe("listClassicRedirects", () => {
  it("yields every redirect title of the namespace across pages", async () => {
    jest
      .mocked(fetchRedirectTitlesPage)
      .mockResolvedValueOnce({ entries: ["A", "B"], next: { apcontinue: "C" } })
      .mockResolvedValueOnce({ entries: ["C"], next: null });

    const titles: string[] = [];
    for await (const title of listClassicRedirects(10)) titles.push(title);

    expect(titles).toEqual(["A", "B", "C"]);
    expect(fetchRedirectTitlesPage).toHaveBeenNthCalledWith(1, 10, {});
    expect(fetchRedirectTitlesPage).toHaveBeenNthCalledWith(2, 10, { apcontinue: "C" });
  });
});
