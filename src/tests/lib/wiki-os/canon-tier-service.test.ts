/** @jest-environment node */
/**
 * The canon tier service (lore groundwork, Task 4): each new revision of an IxWiki page records the tier it declares,
 * in force or pending by who made it and which nations the page had BEFORE the edit; owners accept or reject a pending
 * change, stewards rule on what is left and ratify Common Core; a re-render with no new revision writes nothing.
 * The database is an in-memory fake of just the tables the service touches.
 */
import { TRPCError } from "@trpc/server";
import { db } from "~/server/db";

interface Article {
  id: string;
  title: string;
  source: string;
  namespace: number;
  redirectTargetSlug: string | null;
}
interface Revision {
  id: string;
  articleId: string;
  wikitext: string;
  author: string | null;
  authorId: string | null;
  parentRevisionId: string | null;
  parked: boolean;
}
interface Tier {
  articleId: string;
  baseTier: string;
  commonCoreRatified: boolean;
  ratifiedById: string | null;
  ratifiedAt: Date | null;
  pendingBaseTier: string | null;
  pendingAwaiting: string[];
  pendingCommonCore: string | null;
  pendingRevisionId: string | null;
  pendingById: string | null;
  pendingMwAuthor: string | null;
  lastRevisionId: string | null;
  lastDeclaredBase: string | null;
  lastDeclaredCommonCore: boolean | null;
}
interface TierEvent {
  articleId: string;
  kind: string;
  fromTier: string | null;
  toTier: string | null;
  revisionId: string | null;
  actorUserId: string | null;
  mwAuthor: string | null;
  note: string | null;
}
interface UserRow {
  id: string;
  clerkUserId: string;
  countryId: string | null;
  handle: string | null;
  forumUsername: string | null;
  role: {
    name: string;
    level: number;
    rolePermissions: Array<{ permission: { name: string } }>;
  } | null;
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
  revisions: [] as Revision[],
  tiers: new Map<string, Tier>(),
  events: [] as TierEvent[],
  users: [] as UserRow[],
  countries: [] as CountryRow[],
  claims: [] as Array<{ source: string; name: string; status: string; userId: string }>,
  lore: [] as Array<{ userId: string; countryId: string }>,
  /** Runs once, the first time the evaluation reads the nations: between its read half and its write half. */
  afterRead: null as (() => Promise<void>) | null,
  /** Transactions run one at a time, as the row locks make them for the code under test. */
  queue: Promise.resolve() as Promise<unknown>,
};

jest.mock("~/server/db", () => {
  const fake = {
    wikiArticle: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        store.articles.find((a) => a.id === where.id) ?? null,
      findMany: async () =>
        store.articles.filter((a) => a.namespace === 10 && a.redirectTargetSlug !== null),
    },
    wikiRevision: {
      findFirst: async ({ where }: { where: { articleId: string } }) =>
        [...store.revisions].reverse().find((r) => r.articleId === where.articleId && !r.parked) ??
        null,
      findUnique: async ({ where }: { where: { id: string } }) =>
        store.revisions.find((r) => r.id === where.id) ?? null,
    },
    country: {
      findMany: async ({ where }: { where: { id?: { in: string[] }; realmId?: string } }) => {
        const hook = store.afterRead;
        store.afterRead = null;
        await hook?.();
        return store.countries.filter(
          (c) =>
            (!where.realmId || c.realmId === where.realmId) &&
            (!where.id || where.id.in.includes(c.id))
        );
      },
    },
    countryLoreAuthor: {
      findMany: async ({ where }: { where: { userId: string } }) =>
        store.lore.filter((l) => l.userId === where.userId),
    },
    wikiNameClaim: {
      findFirst: async ({ where }: { where: { source: string; name: string; status: string } }) =>
        store.claims.find(
          (c) => c.source === where.source && c.name === where.name && c.status === where.status
        ) ?? null,
    },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        store.users.find((u) => u.id === where.id) ?? null,
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        store.users.filter((u) => where.id.in.includes(u.id)),
    },
    lorePageTier: {
      findUnique: async ({ where }: { where: { articleId: string } }) =>
        store.tiers.get(where.articleId) ?? null,
      createMany: async ({ data }: { data: Array<{ articleId: string; baseTier: string }> }) => {
        let count = 0;
        for (const { articleId, baseTier } of data) {
          if (store.tiers.has(articleId)) continue;
          store.tiers.set(articleId, {
            articleId,
            baseTier,
            commonCoreRatified: false,
            ratifiedById: null,
            ratifiedAt: null,
            pendingBaseTier: null,
            pendingAwaiting: [],
            pendingCommonCore: null,
            pendingRevisionId: null,
            pendingById: null,
            pendingMwAuthor: null,
            lastRevisionId: null,
            lastDeclaredBase: null,
            lastDeclaredCommonCore: null,
          });
          count += 1;
        }
        return { count };
      },
      update: async ({ where, data }: { where: { articleId: string }; data: Partial<Tier> }) => {
        const next = { ...store.tiers.get(where.articleId)!, ...data };
        store.tiers.set(where.articleId, next);
        return next;
      },
      findMany: async () =>
        [...store.tiers.values()]
          .filter((t) => t.pendingBaseTier !== null || t.pendingCommonCore !== null)
          .map((t) => ({
            ...t,
            article: { title: store.articles.find((a) => a.id === t.articleId)?.title ?? "" },
          })),
    },
    loreTierEvent: {
      createMany: async ({ data }: { data: TierEvent[] }) => {
        store.events.push(...data);
        return { count: data.length };
      },
      create: async ({ data }: { data: TierEvent }) => {
        store.events.push(data);
        return data;
      },
    },
    $queryRaw: async () => [],
    $transaction: (cb: (tx: unknown) => Promise<unknown>) => {
      const run = store.queue.then(() => cb(fake));
      store.queue = run.catch(() => undefined);
      return run;
    },
  };
  return { db: fake };
});

import {
  acceptPendingTier,
  evaluateTier,
  isLoreSteward,
  listTierQueue,
  ownedNationIds,
  pageTier,
  rejectPendingTier,
  stewardRule,
} from "~/lib/wiki-os/services/canon-tier-service";

const ARTICLE = "p1";
let revCounter = 0;

function addArticle(partial: Partial<Article> & { id: string; title: string }): void {
  store.articles.push({
    source: "ixwiki",
    namespace: 0,
    redirectTargetSlug: null,
    ...partial,
  });
}

/** Adds a revision on top of the article's last one; returns its id. */
function addRevision(
  wikitext: string,
  who: { authorId?: string; author?: string } = {},
  articleId = ARTICLE
): string {
  const previous = [...store.revisions].reverse().find((r) => r.articleId === articleId);
  const id = `r${++revCounter}`;
  store.revisions.push({
    id,
    articleId,
    wikitext,
    author: who.author ?? null,
    authorId: who.authorId ?? null,
    parentRevisionId: previous?.id ?? null,
    parked: false,
  });
  return id;
}

function seedTier(overrides: Partial<Tier> = {}): void {
  store.tiers.set(ARTICLE, {
    articleId: ARTICLE,
    baseTier: "canon",
    commonCoreRatified: false,
    ratifiedById: null,
    ratifiedAt: null,
    pendingBaseTier: null,
    pendingAwaiting: [],
    pendingCommonCore: null,
    pendingRevisionId: null,
    pendingById: null,
    pendingMwAuthor: null,
    lastRevisionId: null,
    lastDeclaredBase: null,
    lastDeclaredCommonCore: null,
    ...overrides,
  });
}

const eventKinds = () => store.events.map((e) => e.kind);

beforeEach(() => {
  store.articles = [];
  store.revisions = [];
  store.tiers = new Map();
  store.events = [];
  store.claims = [];
  store.lore = [];
  store.afterRead = null;
  store.queue = Promise.resolve();
  revCounter = 0;
  store.countries = [
    { id: "a", name: "Aland", wikiPageTitle: "Aland", realmId: "default", wikiSource: "ixwiki" },
    { id: "b", name: "Bland", wikiPageTitle: null, realmId: "default", wikiSource: null },
    { id: "c", name: "Cland", wikiPageTitle: null, realmId: "default", wikiSource: "ixwiki" },
    // a realm nation named like a hub category never counts
    { id: "z", name: "Zland", wikiPageTitle: null, realmId: "realm-9", wikiSource: "ixwiki" },
  ];
  const base = { handle: null, forumUsername: null };
  store.users = [
    { id: "uA", clerkUserId: "clerk_A", countryId: "a", ...base, handle: "alice", role: null },
    { id: "uC", clerkUserId: "clerk_C", countryId: "c", ...base, forumUsername: "Cee", role: null },
    { id: "uX", clerkUserId: "clerk_X", countryId: null, ...base, role: null },
    {
      id: "uS",
      clerkUserId: "clerk_S",
      countryId: null,
      ...base,
      role: {
        name: "lorekeeper",
        level: 50,
        rolePermissions: [{ permission: { name: "lore.steward" } }],
      },
    },
    {
      id: "uAdmin",
      clerkUserId: "clerk_admin",
      countryId: null,
      ...base,
      role: { name: "admin", level: 10, rolePermissions: [] },
    },
    {
      id: "uZ",
      clerkUserId: "clerk_Z",
      countryId: "z",
      ...base,
      role: null,
    },
  ];
  addArticle({ id: ARTICLE, title: "Festival" });
});

describe("evaluateTier", () => {
  it("skips a page that is not ixwiki or not in the main namespace", async () => {
    addArticle({ id: "t1", title: "Template:WIP", namespace: 10 });
    addArticle({ id: "i1", title: "Treaty", source: "iiwiki" });
    addRevision("{{WIP}}", {}, "t1");
    addRevision("{{WIP}}", {}, "i1");
    expect(await evaluateTier("t1")).toBe("skipped");
    expect(await evaluateTier("i1")).toBe("skipped");
    expect(await evaluateTier("missing")).toBe("skipped");
    expect(store.tiers.size).toBe(0);
    expect(store.events).toHaveLength(0);
  });

  it("keeps a classic edit by an editor with no approved name claim pending, never in force and never an error", async () => {
    seedTier({ lastRevisionId: "r0" });
    addRevision("Text. [[Category:Aland]]", { authorId: "uA" });
    addRevision("{{WIP}} Text. [[Category:Aland]]", { author: "Stranger" });

    await expect(evaluateTier(ARTICLE)).resolves.toBe("recorded");

    const row = store.tiers.get(ARTICLE)!;
    expect(row.baseTier).toBe("canon");
    expect(row.pendingBaseTier).toBe("draft");
    expect(row.pendingAwaiting).toEqual(["a"]);
    expect(row.pendingMwAuthor).toBe("Stranger");
    expect(row.pendingById).toBeNull();
    expect(eventKinds()).toEqual(["declared"]);
  });

  it("puts the declared base tier in force at once on a page's first revision, and Common Core still needs ratification", async () => {
    const first = addRevision("{{WIP}} [[Category:Common Core]]", { author: "Newcomer" });

    await expect(evaluateTier(ARTICLE)).resolves.toBe("recorded");

    const row = store.tiers.get(ARTICLE)!;
    expect(row.baseTier).toBe("draft");
    expect(row.pendingBaseTier).toBeNull();
    expect(row.commonCoreRatified).toBe(false);
    expect(row.pendingCommonCore).toBe("add");
    expect(row.lastRevisionId).toBe(first);
    expect(eventKinds()).toEqual(expect.arrayContaining(["in_force", "declared"]));
  });

  it("writes no event on a re-render with no new revision", async () => {
    addRevision("{{WIP}}");
    await expect(evaluateTier(ARTICLE)).resolves.toBe("recorded");
    const events = store.events.length;
    const row = { ...store.tiers.get(ARTICLE)! };

    await expect(evaluateTier(ARTICLE)).resolves.toBe("unchanged");
    await expect(evaluateTier(ARTICLE)).resolves.toBe("unchanged");

    expect(store.events).toHaveLength(events);
    expect(store.tiers.get(ARTICLE)).toEqual(row);
  });

  it("puts an owner's edit in force", async () => {
    seedTier();
    addRevision("Text. [[Category:Aland]]");
    addRevision("{{WIP}} Text. [[Category:Aland]]", { authorId: "uA" });

    await evaluateTier(ARTICLE);

    const row = store.tiers.get(ARTICLE)!;
    expect(row.baseTier).toBe("draft");
    expect(row.pendingBaseTier).toBeNull();
    expect(store.events.find((e) => e.kind === "in_force")).toMatchObject({
      fromTier: "canon",
      toTier: "draft",
      actorUserId: "uA",
    });
  });

  it("maps a classic author to a user through an approved name claim", async () => {
    seedTier();
    store.claims.push({ source: "ixwiki", name: "Alice w", status: "APPROVED", userId: "uA" });
    store.claims.push({ source: "ixwiki", name: "Pending one", status: "PENDING", userId: "uA" });
    addRevision("Text. [[Category:Aland]]");
    addRevision("{{WIP}} Text. [[Category:Aland]]", { author: "Alice_w" });

    await evaluateTier(ARTICLE);

    expect(store.tiers.get(ARTICLE)!.baseTier).toBe("draft");
  });

  it("reads the page's nations from the revision before the edit, not the new one", async () => {
    seedTier();
    addRevision("Text about nobody.");
    addRevision("{{WIP}} Text. [[Category:Aland]]", { authorId: "uA" });

    await evaluateTier(ARTICLE);

    const row = store.tiers.get(ARTICLE)!;
    expect(row.baseTier).toBe("canon");
    expect(row.pendingBaseTier).toBe("draft");
  });

  it("makes a page shared by several nations pending, awaiting the other nations", async () => {
    seedTier();
    addRevision("Text. [[Category:Aland]] [[Category:Cland]]");
    addRevision("{{WIP}} Text. [[Category:Aland]] [[Category:Cland]]", { authorId: "uA" });

    await evaluateTier(ARTICLE);

    const row = store.tiers.get(ARTICLE)!;
    expect(row.baseTier).toBe("canon");
    expect(row.pendingBaseTier).toBe("draft");
    expect(row.pendingAwaiting).toEqual(["c"]);
    expect(row.pendingById).toBe("uA");
  });

  it("counts a template written with its Template: namespace and one behind a redirect", async () => {
    addArticle({
      id: "t2",
      title: "Template:Unfinished",
      namespace: 10,
      redirectTargetSlug: "Template:WIP",
    });
    addRevision("{{Template:WIP}} first");
    await evaluateTier(ARTICLE);
    expect(store.tiers.get(ARTICLE)!.baseTier).toBe("draft");

    addArticle({ id: "p2", title: "Other festival" });
    addRevision("{{unfinished}} second", {}, "p2");
    await evaluateTier("p2");
    expect(store.tiers.get("p2")!.baseTier).toBe("draft");
  });

  it("takes the markers a page already had as in force when it has no record yet", async () => {
    addRevision("{{WIP}} old text");
    addRevision("{{WIP}} new text", { author: "Stranger" });

    await evaluateTier(ARTICLE);

    const row = store.tiers.get(ARTICLE)!;
    expect(row.baseTier).toBe("draft");
    expect(row.pendingBaseTier).toBeNull();
    expect(eventKinds()).toEqual(["grandfathered"]);
  });

  it("withdraws a pending change when a later revision declares the tier in force again", async () => {
    seedTier({ pendingBaseTier: "draft", pendingRevisionId: "r1" });
    addRevision("Text.");
    addRevision("Text, reverted.", { author: "Stranger" });

    await evaluateTier(ARTICLE);

    const row = store.tiers.get(ARTICLE)!;
    expect(row.pendingBaseTier).toBeNull();
    expect(row.pendingRevisionId).toBeNull();
  });

  it("lets a steward remove Common Core at once, and keeps the removal pending for anyone else", async () => {
    seedTier({ commonCoreRatified: true, ratifiedById: "uS", ratifiedAt: new Date() });
    addRevision("[[Category:Common Core]] text");
    addRevision("text", { authorId: "uA" });
    await evaluateTier(ARTICLE);
    expect(store.tiers.get(ARTICLE)).toMatchObject({
      commonCoreRatified: true,
      pendingCommonCore: "remove",
    });

    store.tiers.clear();
    store.revisions = [];
    seedTier({ commonCoreRatified: true, ratifiedById: "uS", ratifiedAt: new Date() });
    addRevision("[[Category:Common Core]] text");
    addRevision("text", { authorId: "uS" });
    await evaluateTier(ARTICLE);
    expect(store.tiers.get(ARTICLE)).toMatchObject({
      commonCoreRatified: false,
      pendingCommonCore: null,
      ratifiedById: null,
    });
    expect(eventKinds()).toContain("removed");
  });

  it("writes one set of events when two evaluations of one revision run at once", async () => {
    seedTier();
    addRevision("Text. [[Category:Aland]] [[Category:Cland]]");
    addRevision("{{WIP}} Text. [[Category:Aland]] [[Category:Cland]]", { authorId: "uA" });

    const outcomes = await Promise.all([evaluateTier(ARTICLE), evaluateTier(ARTICLE)]);

    expect([...outcomes].sort()).toEqual(["recorded", "unchanged"]);
    expect(eventKinds()).toEqual(["declared"]);
  });

  it("writes one row and one event set when two first evaluations of a new page run at once", async () => {
    addRevision("{{WIP}} first");

    const outcomes = await Promise.all([evaluateTier(ARTICLE), evaluateTier(ARTICLE)]);

    expect([...outcomes].sort()).toEqual(["recorded", "unchanged"]);
    expect(eventKinds()).toEqual(["in_force"]);
    expect(store.tiers.get(ARTICLE)).toMatchObject({ baseTier: "draft", pendingBaseTier: null });
  });

  it("does not undo an owner's acceptance that lands between the read and the write", async () => {
    seedTier({
      lastRevisionId: "r2",
      pendingBaseTier: "draft",
      pendingAwaiting: ["c"],
      pendingRevisionId: "r2",
      pendingById: "uA",
    });
    addRevision("Text. [[Category:Aland]] [[Category:Cland]]");
    addRevision("{{WIP}} Text. [[Category:Aland]] [[Category:Cland]]", { authorId: "uA" });
    // lastRevisionId r2 is not the revision below (r3), so the evaluation reads it
    addRevision("{{WIP}} Text again. [[Category:Aland]] [[Category:Cland]]", {
      author: "Stranger",
    });
    store.tiers.get(ARTICLE)!.lastRevisionId = "r2";
    store.afterRead = () => acceptPendingTier(ARTICLE, "uC");

    await expect(evaluateTier(ARTICLE)).resolves.toBe("recorded");

    expect(store.tiers.get(ARTICLE)).toMatchObject({
      baseTier: "draft",
      pendingBaseTier: null,
      pendingAwaiting: [],
      pendingRevisionId: null,
      pendingById: null,
      lastRevisionId: "r3",
    });
  });

  it("sends a change to the stewards when the previous revision is named but missing, never in force", async () => {
    seedTier();
    store.revisions.push({
      id: "r-orphan",
      articleId: ARTICLE,
      wikitext: "{{WIP}} Text. [[Category:Aland]]",
      author: null,
      authorId: "uA",
      parentRevisionId: "gone",
      parked: false,
    });

    await evaluateTier(ARTICLE);

    expect(store.tiers.get(ARTICLE)).toMatchObject({
      baseTier: "canon",
      pendingBaseTier: "draft",
      pendingAwaiting: [],
    });
  });

  it("does not put a new page's tier in force when its previous revision is missing", async () => {
    store.revisions.push({
      id: "r-orphan",
      articleId: ARTICLE,
      wikitext: "{{WIP}} text",
      author: "Newcomer",
      authorId: null,
      parentRevisionId: "gone",
      parked: false,
    });

    await evaluateTier(ARTICLE);

    expect(store.tiers.get(ARTICLE)).toMatchObject({
      baseTier: "canon",
      pendingBaseTier: "draft",
      pendingAwaiting: [],
    });
  });
});

describe("a declaration is a change from what the previous revision declared", () => {
  /** A sole-owner page (Aland) where a stranger tags it Non-canon and the owner rejects the tag. */
  async function rejectedStrangerTag(): Promise<void> {
    seedTier();
    addRevision("Text. [[Category:Aland]]");
    addRevision("{{NonCanon}} Text. [[Category:Aland]]", { authorId: "uX" });
    await evaluateTier(ARTICLE);
    await rejectPendingTier(ARTICLE, "uA", "Not canon-breaking");
  }

  it("keeps a stranger's pending tag pending through the owner's typo fix, which does not adopt it", async () => {
    seedTier();
    addRevision("Text. [[Category:Aland]]");
    addRevision("{{NonCanon}} Text. [[Category:Aland]]", { authorId: "uX" });
    await evaluateTier(ARTICLE);
    const before = { ...store.tiers.get(ARTICLE)! };

    addRevision("{{NonCanon}} Text, typo fixed. [[Category:Aland]]", { authorId: "uA" });
    await expect(evaluateTier(ARTICLE)).resolves.toBe("recorded");

    expect(store.tiers.get(ARTICLE)).toMatchObject({
      baseTier: "canon",
      pendingBaseTier: "non_canon",
      pendingAwaiting: ["a"],
      pendingById: "uX",
      pendingRevisionId: before.pendingRevisionId,
    });
    expect(eventKinds()).toEqual(["declared"]);
  });

  it("does not put a rejected tag in force when the sole owner edits the page next", async () => {
    await rejectedStrangerTag();
    const events = store.events.length;

    addRevision("{{NonCanon}} Text, typo fixed. [[Category:Aland]]", { authorId: "uA" });
    await evaluateTier(ARTICLE);

    expect(store.tiers.get(ARTICLE)).toMatchObject({
      baseTier: "canon",
      pendingBaseTier: "non_canon",
      pendingAwaiting: [],
    });
    expect(store.events).toHaveLength(events);
  });

  it("does not queue a rejected tag again when a stranger edits the page next", async () => {
    await rejectedStrangerTag();
    const events = store.events.length;

    addRevision("{{NonCanon}} More text. [[Category:Aland]]", { authorId: "uX" });
    await evaluateTier(ARTICLE);

    expect(store.tiers.get(ARTICLE)).toMatchObject({
      pendingBaseTier: "non_canon",
      pendingAwaiting: [],
    });
    expect(store.events).toHaveLength(events);
    expect(await listTierQueue("uA")).toEqual([]);
  });

  it("treats a changed tag after a rejection as a new declaration", async () => {
    await rejectedStrangerTag();

    addRevision("{{FutureLore}} Text. [[Category:Aland]]", { authorId: "uX" });
    await evaluateTier(ARTICLE);

    expect(store.tiers.get(ARTICLE)).toMatchObject({
      baseTier: "canon",
      pendingBaseTier: "future",
      pendingAwaiting: ["a"],
      lastDeclaredBase: "future",
    });
    expect(store.events.at(-1)).toMatchObject({ kind: "declared", toTier: "future" });
  });

  it("lets the owner put a different tier in force after a rejection, and withdraws the old pending tag", async () => {
    await rejectedStrangerTag();

    addRevision("{{WIP}} Text. [[Category:Aland]]", { authorId: "uA" });
    await evaluateTier(ARTICLE);

    expect(store.tiers.get(ARTICLE)).toMatchObject({
      baseTier: "draft",
      pendingBaseTier: null,
      lastDeclaredBase: "draft",
    });
  });

  it("remembers a Common Core marker a steward declined, so the next edit does not queue it again", async () => {
    seedTier();
    addRevision("Text.");
    addRevision("[[Category:Common Core]] Text.", { authorId: "uX" });
    await evaluateTier(ARTICLE);
    await stewardRule(ARTICLE, "uS", false, "Not yet");
    const events = store.events.length;

    addRevision("[[Category:Common Core]] Text, typo fixed.", { authorId: "uX" });
    await evaluateTier(ARTICLE);

    expect(store.tiers.get(ARTICLE)).toMatchObject({
      pendingCommonCore: null,
      commonCoreRatified: false,
      lastDeclaredCommonCore: true,
    });
    expect(store.events).toHaveLength(events);
  });

  it("falls back to the pending tier for a row older than the remembered declaration", async () => {
    seedTier({ pendingBaseTier: "non_canon", pendingAwaiting: ["a"], lastRevisionId: "r0" });
    addRevision("{{NonCanon}} Text. [[Category:Aland]]");
    addRevision("{{NonCanon}} Text, typo fixed. [[Category:Aland]]", { authorId: "uA" });

    await evaluateTier(ARTICLE);

    expect(store.tiers.get(ARTICLE)).toMatchObject({
      baseTier: "canon",
      pendingBaseTier: "non_canon",
      lastDeclaredBase: "non_canon",
    });
  });
});

describe("owner and steward actions", () => {
  async function sharedPending(): Promise<void> {
    seedTier();
    addRevision("Text. [[Category:Aland]] [[Category:Cland]]");
    addRevision("{{WIP}} Text. [[Category:Aland]] [[Category:Cland]]", { authorId: "uA" });
    await evaluateTier(ARTICLE);
  }

  it("lets the awaited owner accept, which puts the tier in force", async () => {
    await sharedPending();

    await acceptPendingTier(ARTICLE, "uC");

    const row = store.tiers.get(ARTICLE)!;
    expect(row.baseTier).toBe("draft");
    expect(row.pendingBaseTier).toBeNull();
    expect(row.pendingAwaiting).toEqual([]);
    expect(eventKinds()).toEqual(expect.arrayContaining(["accepted", "in_force"]));
  });

  it("refuses a user who owns no awaited nation with FORBIDDEN", async () => {
    await sharedPending();

    const attempt = acceptPendingTier(ARTICLE, "uX");
    await expect(attempt).rejects.toBeInstanceOf(TRPCError);
    await expect(attempt).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(rejectPendingTier(ARTICLE, "uA", "no")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(store.tiers.get(ARTICLE)!.baseTier).toBe("canon");
  });

  it("sends a rejection to the stewards' queue", async () => {
    await sharedPending();

    await rejectPendingTier(ARTICLE, "uC", "Not ready");

    const row = store.tiers.get(ARTICLE)!;
    expect(row.pendingAwaiting).toEqual([]);
    expect(row.pendingBaseTier).toBe("draft");
    expect(store.events.find((e) => e.kind === "rejected")).toMatchObject({
      actorUserId: "uC",
      note: "Not ready",
    });
    expect(await listTierQueue("uS")).toEqual([
      expect.objectContaining({
        articleId: ARTICLE,
        title: "Festival",
        currentTier: "canon",
        requested: "draft",
        awaitingNations: [],
        byName: "alice",
        viewerIsSteward: true,
        viewerOwnsAwaiting: false,
      }),
    ]);
    expect(await listTierQueue("uC")).toEqual([]);
  });

  it("awaits all the page's nations for a stranger, so an owner sees the change and can accept it", async () => {
    seedTier();
    addRevision("Text. [[Category:Aland]] [[Category:Cland]]");
    addRevision("{{WIP}} Text. [[Category:Aland]] [[Category:Cland]]", { authorId: "uX" });
    await evaluateTier(ARTICLE);

    expect(store.tiers.get(ARTICLE)).toMatchObject({
      baseTier: "canon",
      pendingBaseTier: "draft",
      pendingAwaiting: ["a", "c"],
    });
    expect(await listTierQueue("uA")).toEqual([
      expect.objectContaining({ awaitingNations: ["a", "c"], viewerOwnsAwaiting: true }),
    ]);
    await acceptPendingTier(ARTICLE, "uA");
    expect(store.tiers.get(ARTICLE)).toMatchObject({ baseTier: "canon", pendingAwaiting: ["c"] });
    await acceptPendingTier(ARTICLE, "uC");
    expect(store.tiers.get(ARTICLE)).toMatchObject({ baseTier: "draft", pendingBaseTier: null });
  });

  it("awaits the page's nations for an editor who maps to no user, and the stewards alone on a nation-less page", async () => {
    seedTier();
    addRevision("Text. [[Category:Aland]]");
    addRevision("{{WIP}} Text. [[Category:Aland]]", { author: "Nobody" });
    await evaluateTier(ARTICLE);
    expect(store.tiers.get(ARTICLE)).toMatchObject({ pendingAwaiting: ["a"] });

    addArticle({ id: "p2", title: "Bare page" });
    addRevision("Text.", {}, "p2");
    addRevision("{{WIP}} Text.", { authorId: "uX" }, "p2");
    await evaluateTier("p2");
    expect(store.tiers.get("p2")).toMatchObject({ pendingBaseTier: "draft", pendingAwaiting: [] });
  });

  it("lists a pending row to the owners it awaits and to stewards", async () => {
    await sharedPending();

    expect(await listTierQueue("uC")).toEqual([
      expect.objectContaining({
        awaitingNations: ["c"],
        awaitingNationNames: ["Cland"],
        viewerIsSteward: false,
        revisionId: "r2",
        viewerOwnsAwaiting: true,
        pendingFrom: "canon",
        pendingTo: "draft",
      }),
    ]);
    expect(await listTierQueue("uS")).toEqual([
      expect.objectContaining({
        awaitingNations: ["c"],
        viewerOwnsAwaiting: false,
        viewerIsSteward: true,
      }),
    ]);
    expect(await listTierQueue("uX")).toEqual([]);
  });

  it("lets a steward rule on a row that still waits on owners, and on a base change with Common Core added in one edit", async () => {
    seedTier();
    addRevision("Text. [[Category:Aland]] [[Category:Cland]]");
    addRevision("{{WIP}} [[Category:Common Core]] Text. [[Category:Aland]] [[Category:Cland]]", {
      authorId: "uA",
    });
    await evaluateTier(ARTICLE);
    expect(store.tiers.get(ARTICLE)).toMatchObject({
      pendingBaseTier: "draft",
      pendingAwaiting: ["c"],
      pendingCommonCore: "add",
    });

    expect(await listTierQueue("uS")).toEqual([
      expect.objectContaining({ awaitingNations: ["c"], viewerIsSteward: true }),
    ]);
    await stewardRule(ARTICLE, "uS", true, "Both");
    expect(store.tiers.get(ARTICLE)).toMatchObject({
      baseTier: "draft",
      commonCoreRatified: true,
      pendingBaseTier: null,
      pendingCommonCore: null,
      pendingAwaiting: [],
    });
  });

  it("names the awaited nations in order, falling back to the id for a missing row, in one query", async () => {
    await sharedPending();
    store.tiers.get(ARTICLE)!.pendingAwaiting = ["c", "gone", "a"];
    const spy = jest.spyOn(db.country, "findMany");

    const [row] = await listTierQueue("uS");

    expect(row?.awaitingNationNames).toEqual(["Cland", "gone", "Aland"]);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("reads the tier a pending change would put in force, for any viewer", async () => {
    expect(await pageTier(ARTICLE)).toEqual({
      tier: "canon",
      pending: false,
      pendingFrom: null,
      pendingTo: null,
    });
    await sharedPending();

    expect(await pageTier(ARTICLE)).toEqual({
      tier: "canon",
      pending: true,
      pendingFrom: "canon",
      pendingTo: "draft",
    });
  });

  it("reads Common Core as the change while its ratification is pending", async () => {
    addRevision("[[Category:Common Core]] text");
    await evaluateTier(ARTICLE);

    expect(await pageTier(ARTICLE)).toEqual({
      tier: "canon",
      pending: true,
      pendingFrom: "canon",
      pendingTo: "common_core",
    });
  });

  it("lets a steward ratify a Common Core declaration", async () => {
    addRevision("[[Category:Common Core]] text");
    await evaluateTier(ARTICLE);
    expect(store.tiers.get(ARTICLE)!.pendingCommonCore).toBe("add");

    await stewardRule(ARTICLE, "uS", true, "Good");

    const row = store.tiers.get(ARTICLE)!;
    expect(row.commonCoreRatified).toBe(true);
    expect(row.ratifiedById).toBe("uS");
    expect(row.ratifiedAt).toBeInstanceOf(Date);
    expect(row.pendingCommonCore).toBeNull();
    expect(eventKinds()).toContain("ratified");
  });

  it("lets a steward accept or reject a base tier pending change, and refuses a non-steward", async () => {
    await sharedPending();
    await expect(stewardRule(ARTICLE, "uX", true)).rejects.toMatchObject({ code: "FORBIDDEN" });

    await stewardRule(ARTICLE, "uS", false, "Keep canon");
    expect(store.tiers.get(ARTICLE)).toMatchObject({ baseTier: "canon", pendingBaseTier: null });

    store.tiers.get(ARTICLE)!.pendingBaseTier = "future";
    await stewardRule(ARTICLE, "uAdmin", true);
    expect(store.tiers.get(ARTICLE)).toMatchObject({ baseTier: "future", pendingBaseTier: null });
    expect(eventKinds()).toContain("steward_ruled");
  });

  it("lets a steward accept a Common Core removal", async () => {
    seedTier({
      commonCoreRatified: true,
      ratifiedById: "uS",
      ratifiedAt: new Date(),
      pendingCommonCore: "remove",
    });

    await stewardRule(ARTICLE, "uS", true);

    expect(store.tiers.get(ARTICLE)).toMatchObject({
      commonCoreRatified: false,
      ratifiedById: null,
      pendingCommonCore: null,
    });
    expect(eventKinds()).toContain("removed");
  });

  it("answers NOT_FOUND when there is nothing pending", async () => {
    seedTier();
    await expect(acceptPendingTier(ARTICLE, "uA")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(stewardRule(ARTICLE, "uS", true)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("isLoreSteward and ownedNationIds", () => {
  it("is true for the lore.steward permission or an admin role, false otherwise", async () => {
    expect(await isLoreSteward("uS")).toBe(true);
    expect(await isLoreSteward("uAdmin")).toBe(true);
    expect(await isLoreSteward("uA")).toBe(false);
    expect(await isLoreSteward("nobody")).toBe(false);
  });

  it("returns the user's country and their lore team nations, default realm only", async () => {
    store.lore.push({ userId: "uA", countryId: "b" }, { userId: "uA", countryId: "z" });
    expect((await ownedNationIds("uA")).sort()).toEqual(["a", "b"]);
    expect(await ownedNationIds("uZ")).toEqual([]);
    expect(await ownedNationIds("uX")).toEqual([]);
  });
});
