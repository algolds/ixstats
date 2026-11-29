/** @jest-environment node */
// `jest` is deliberately NOT imported from "@jest/globals": the hoisted jest.mock() factories rely on the ambient global.
/**
 * The `wiki-recentchanges` cron (runAutoSyncCycle) lists edits and page creations of every namespace with no redirect
 * filter, so a redirect created or changed on classic is imported like any page, with its target stored
 * (`redirectTargetSlug`, from `headFieldsOf`). The real cycle runs over the in-memory tables and a stateful fake MediaWiki.
 */
jest.mock("~/lib/wiki-os/config", () =>
  jest
    .requireActual("~/tests/helpers/live-wikios-config")
    .withLiveEnvironment(jest.requireActual("~/lib/wiki-os/config"))
);
jest.mock("~/server/db", () => {
  const fake = jest
    .requireActual("~/tests/helpers/fake-wiki-db")
    .createFakeWikiDb({ prisma: true });
  return { __esModule: true, fake, db: fake.db, isDatabaseReadOnly: true };
});
jest.mock("~/lib/identity/claim-tags", () => ({
  tagRevisionsOfName: jest.fn().mockResolvedValue(1),
}));
jest.mock("~/lib/wiki-os/services/mirror-outbox", () => ({
  __esModule: true,
  ...jest.requireActual("~/lib/wiki-os/services/mirror-outbox"),
  scheduleMirrorKick: jest.fn(),
}));
jest.mock("~/lib/notifications/api", () => ({
  __esModule: true,
  notificationAPI: { create: jest.fn(), createMany: jest.fn().mockResolvedValue([]) },
}));
jest.mock("~/lib/wiki-os/adapters/mediawiki/parsoid", () => ({
  __esModule: true,
  ...jest.requireActual("~/lib/wiki-os/adapters/mediawiki/parsoid"),
  renderArticleViaMediaWiki: jest.fn(async (wikitext: string) => ({
    html: `<p>${wikitext}</p>`,
    metadata: null,
  })),
}));

jest.mock("~/lib/wiki-os/services/canon-tier-service", () => ({
  __esModule: true,
  evaluateTier: jest.fn().mockResolvedValue(undefined),
}));

import { invalidateCsrfToken } from "~/lib/wiki-os/adapters/mediawiki/csrf-cache";
import { wikiBridgeCache } from "~/lib/wiki-os/adapters/mediawiki/bridge/types";
import { runAutoSyncCycle } from "~/lib/wiki-os/services/auto-sync-service";
import { mwSha1Base36 } from "~/lib/wiki-os/xml/sha1";
import { createFakeMediaWikiSite } from "~/tests/helpers/fake-mediawiki-site";
import { API_URL } from "~/tests/helpers/fake-mediawiki";
import type { createFakeWikiDb } from "~/tests/helpers/fake-wiki-db";

const { fake } = jest.requireMock("~/server/db") as { fake: ReturnType<typeof createFakeWikiDb> };
const { tables } = fake;

const realFetch = global.fetch;
let site: ReturnType<typeof createFakeMediaWikiSite>;

const articleTitled = (title: string) => tables.wikiArticle.rows.find((row) => row.title === title);

beforeEach(() => {
  fake.reset();
  wikiBridgeCache.clear();
  jest.clearAllMocks();
  invalidateCsrfToken();
  process.env.WIKIOS_MEDIAWIKI_API = API_URL;
  process.env.WIKIOS_MEDIAWIKI_BOT_USER = "WikiOSMirror@wikios";
  process.env.WIKIOS_MEDIAWIKI_BOT_TOKEN = "bot-password";
  site = createFakeMediaWikiSite();
  global.fetch = site.fetch as never;
  tables.systemConfig.seed(
    { key: "wikiAutoSync.rcHighWater", value: site.now() },
    { key: "wikiAutoSync.logHighWater", value: site.now() }
  );
});

afterEach(() => {
  global.fetch = realFetch;
});

describe("the recent-changes sync and redirects", () => {
  it("imports a redirect created on classic, with its target stored", async () => {
    site.editAs("Foo", "Old Name", "#REDIRECT [[Caphiria#History]]");

    await runAutoSyncCycle();

    expect(articleTitled("Old Name")).toMatchObject({
      status: "PUBLISHED",
      redirectTargetSlug: "Caphiria",
      redirectTargetFragment: "History",
    });
  });

  it("stores the new target when classic changes an existing redirect, and clears it when it stops being one", async () => {
    const first = site.editAs("Foo", "Old Name", "#REDIRECT [[Caphiria]]");
    tables.wikiArticle.insert({
      title: "Old Name",
      slug: "old_name",
      wikitext: first.text,
      mwPageId: site.pages.get("Old Name")!.pageid,
      mwLatestRevId: first.revid,
      redirectTargetSlug: "Caphiria",
      htmlSyncedAt: new Date("2026-09-01"),
    });
    tables.wikiRevision.insert({
      articleId: articleTitled("Old Name")!.id,
      wikitext: first.text,
      byteSize: first.text.length,
      mwRevId: first.revid,
      sha1: mwSha1Base36(first.text),
      author: "Foo",
      createdAt: new Date("2026-09-01"),
    });

    site.editAs("Foo", "Old Name", "#REDIRECT [[Urcea]]");
    await runAutoSyncCycle();
    expect(articleTitled("Old Name")).toMatchObject({ redirectTargetSlug: "Urcea" });

    site.editAs("Foo", "Old Name", "Now a real page.");
    await runAutoSyncCycle();
    expect(articleTitled("Old Name")).toMatchObject({ redirectTargetSlug: null });
  });
});
