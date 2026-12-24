/** @jest-environment node */
/**
 * What a nation's record shows to whom, on the in-memory client so the real queries run: nations of unpublished realms,
 * the two admin "hide" switches, and records that belong to their parties until they take effect (owner ruling
 * 2026-12-23).
 */
let mockDb: unknown;
jest.mock("~/server/db", () => ({
  get db() {
    return mockDb;
  },
}));

import * as z from "zod";
import { newsGenerator } from "~/lib/diplomacy/news-generator";
import {
  createCallerFactory,
  createTRPCRouter,
  protectedProcedure,
  publicProcedure,
} from "~/server/api/trpc";
import { blurbsBrowseRouter } from "~/server/api/routers/blurbs/browse";
import { blurbsRespondRouter } from "~/server/api/routers/blurbs/respond";
import { diplomaticCoreRelationsRouter } from "~/server/api/routers/diplomacy/core/relations";
import { diplomaticPoliciesRouter } from "~/server/api/routers/diplomacy/policies";
import { diplomaticScenariosScenariosRouter } from "~/server/api/routers/diplomaticScenarios/scenarios";
import { securityRouter } from "~/server/api/routers/security";
import { thinkpagesThinktanksRouter } from "~/server/api/routers/thinkpages/thinktanks";
import { createMemoryPrisma, type MemoryPrisma } from "~/tests/helpers/memory-prisma";
import { addIxnay, addNation, addOwner, asOwner, type Owner } from "~/tests/helpers/nation-world";
import { createMockCallerContext, type MockCallerContext } from "~/tests/helpers/router-context";

const BASE = new Date("2040-01-01T00:00:00Z");
let db: MemoryPrisma;
let lena: Owner; // plays home
let otto: Owner; // plays rival
let tess: Owner; // plays third, no party to anything between home and rival

const as = (owner: Owner) => asOwner(db as never, owner);
const visitor = () =>
  createMockCallerContext({
    db,
    auth: null,
    user: null,
    rateLimitIdentifier: `visitor-${Math.random()}`,
  });
const admin = () =>
  createMockCallerContext({
    db,
    auth: { userId: "admin-clerk" },
    user: { id: "admin", clerkUserId: "admin-clerk", countryId: null, role: { name: "admin" } },
    rateLimitIdentifier: `admin-${Math.random()}`,
  });

beforeEach(async () => {
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
  db = createMemoryPrisma();
  mockDb = db;
  await addIxnay(db as never);
  for (const id of ["home", "rival", "third"]) {
    await addNation(db as never, { id, name: id, baselineDate: BASE });
  }
  lena = await addOwner(db as never, "lena", "home");
  otto = await addOwner(db as never, "otto", "rival");
  tess = await addOwner(db as never, "tess", "third");
});
afterEach(() => jest.restoreAllMocks());

describe("a nation of an unpublished realm", () => {
  const read = createCallerFactory(
    createTRPCRouter({
      one: publicProcedure.input(z.object({ countryId: z.string() })).query(() => "read"),
      many: protectedProcedure
        .input(z.object({ countryIds: z.array(z.string()) }))
        .query(() => "read"),
    })
  );
  let hana: Owner; // owns the hidden nation, but is acting as another

  beforeEach(async () => {
    await db.realm.create({
      data: { id: "wip", slug: "wip", name: "Wip", ownerId: "fay-clerk", status: "draft" },
    });
    await addNation(db as never, { id: "hidden", realmId: "wip", baselineDate: BASE });
    hana = await addOwner(db as never, "hana", null);
    await db.country.update({ where: { id: "hidden" }, data: { ownerUserId: "hana" } });
  });

  it("is not found by strangers, alone or in a list; published nations read as before", async () => {
    const gone = { code: "NOT_FOUND" };
    await expect(read(visitor()).one({ countryId: "hidden" })).rejects.toMatchObject(gone);
    await expect(read(as(tess)).one({ countryId: "hidden" })).rejects.toMatchObject(gone);
    await expect(read(as(tess)).many({ countryIds: ["home", "hidden"] })).rejects.toMatchObject(
      gone
    );
    await expect(read(visitor()).one({ countryId: "home" })).resolves.toBe("read");
    await expect(read(as(tess)).many({ countryIds: ["home", "rival"] })).resolves.toBe("read");
  });

  it("is read by its owner, the realm's founder and an admin", async () => {
    const fay = await addOwner(db as never, "fay", null);
    for (const ctx of [as(hana), as(fay), admin()]) {
      await expect(read(ctx).one({ countryId: "hidden" })).resolves.toBe("read");
    }
  });
});

describe("the admin hide switches", () => {
  const security = createCallerFactory(securityRouter);
  const relations = createCallerFactory(diplomaticCoreRelationsRouter);

  beforeEach(async () => {
    await db.militaryOperation.create({
      data: { countryId: "home", operationType: "exercise", name: "Open drill", status: "active" },
    });
    await db.diplomaticRelation.create({
      data: {
        country1: "home",
        country2: "rival",
        relationship: "neutral",
        strength: 50,
        lastContact: BASE,
        status: "active",
      },
    });
  });
  const seen = async (ctx: () => MockCallerContext) => ({
    operations: (await security(ctx()).getOperations({ countryId: "home" })).length,
    relations: (await relations(ctx()).getRelationships({ countryId: "home" })).length,
  });

  it("each empty their part of the record for outsiders only", async () => {
    expect(await seen(visitor)).toEqual({ operations: 1, relations: 1 });
    await db.country.update({ where: { id: "home" }, data: { hideStratcommIntel: true } });
    expect(await seen(visitor)).toEqual({ operations: 0, relations: 1 });
    await expect(
      security(as(tess)).getSecurityAssessment({ countryId: "home" })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await db.country.update({
      where: { id: "home" },
      data: { hideStratcommIntel: false, hideDiplomaticOps: true },
    });
    expect(await seen(() => as(tess))).toEqual({ operations: 1, relations: 0 });
    expect(await seen(() => as(lena))).toEqual({ operations: 1, relations: 1 });
    expect(await seen(admin)).toEqual({ operations: 1, relations: 1 });
  });
});

describe("records between two nations", () => {
  const relations = createCallerFactory(diplomaticCoreRelationsRouter);
  const policies = createCallerFactory(diplomaticPoliciesRouter);
  const scenarios = createCallerFactory(diplomaticScenariosScenariosRouter);
  const security = createCallerFactory(securityRouter);

  it("shows a stance to the two nations only", async () => {
    await db.diplomaticRelation.create({
      data: {
        country1: "home",
        country2: "rival",
        relationship: "neutral",
        strength: 50,
        lastContact: BASE,
        status: "active",
        goalCountry1: "HEGEMONY",
        goalCountry2: "COEXIST",
      },
    });
    const stances = async (ctx: MockCallerContext) => {
      const [row] = await relations(ctx).getRelationships({ countryId: "home" });
      return [row!.goalSelf, row!.goalTarget];
    };
    expect(await stances(visitor())).toEqual([null, null]);
    expect(await stances(as(tess))).toEqual([null, null]);
    expect(await stances(as(lena))).toEqual(["HEGEMONY", "COEXIST"]);
    expect(await stances(as(otto))).toEqual(["HEGEMONY", "COEXIST"]);
  });

  it("shows a proposal to the two nations until it takes effect", async () => {
    const action = (id: string, actionType: string, status: string) =>
      db.foreignPolicyAction.create({
        data: { id, initiatorId: "home", targetId: "rival", actionType, status },
      });
    await action("pending", "free_trade", "proposed");
    await action("unanswered", "free_trade", "expired");
    await action("declined", "free_trade", "declined");
    await action("sanction", "sanction", "active");
    await action("oldSanction", "sanction", "expired");
    const ids = async (ctx: MockCallerContext) =>
      (await policies(ctx).getActiveForeignPolicies({ countryId: "home", includeExpired: true }))
        .map((a) => a.id)
        .sort();
    expect(await ids(as(tess))).toEqual(["oldSanction", "sanction"]);
    expect(await ids(visitor())).toEqual(["oldSanction", "sanction"]);
    expect(await ids(as(otto))).toHaveLength(5);
  });

  it("shows an open scenario to the two nations, and how it ended to everyone", async () => {
    const scenario = (title: string, status: string) =>
      db.culturalScenario.create({
        data: {
          type: "border_dispute",
          title,
          narrative: "N",
          country1Id: "home",
          country2Id: "rival",
          country1Name: "home",
          country2Name: "rival",
          relationshipState: "neutral",
          relationshipStrength: 50,
          responseOptions: "[]",
          tags: "[]",
          culturalImpact: 0,
          diplomaticRisk: 0,
          economicCost: 0,
          status,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
    await scenario("open", "active");
    await scenario("ended", "completed");
    await scenario("lapsed", "expired");
    const titles = async (ctx: () => MockCallerContext) => {
      const read = async (isActive: boolean) =>
        (await scenarios(ctx()).getAllScenarios({ countryId: "home", isActive })).scenarios.map(
          (s: { title: string }) => s.title
        );
      return [...(await read(true)), ...(await read(false))].sort();
    };
    expect(await titles(visitor)).toEqual(["ended"]);
    expect(await titles(() => as(tess))).toEqual(["ended"]);
    expect(await titles(() => as(otto))).toEqual(["ended", "lapsed", "open"]);
    expect(await titles(admin)).toEqual(["ended", "lapsed", "open"]);
  });

  it("shows a planned operation to its owner, and a challenge to the two nations", async () => {
    await db.militaryOperation.create({
      data: { countryId: "home", operationType: "exercise", name: "Secret", status: "planned" },
    });
    for (const [status, winner] of [
      ["proposed", null],
      ["resolved", "home"],
    ] as const) {
      await db.militaryConflict.create({
        data: { type: "pvp", initiatorId: "home", defenderId: "rival", status, winner },
      });
    }
    const counts = async (ctx: () => MockCallerContext) => [
      (await security(ctx()).getOperations({ countryId: "home" })).length,
      (await security(ctx()).getConflicts({ countryId: "home" })).length,
    ];
    expect(await counts(visitor)).toEqual([0, 1]);
    expect(await counts(() => as(otto))).toEqual([0, 2]);
    expect(await counts(() => as(lena))).toEqual([1, 2]);
  });

  it("shows an alliance's open votes to its members only", async () => {
    const alliance = await db.alliance.create({ data: { name: "Pact" } });
    await db.allianceMember.create({ data: { allianceId: alliance.id, countryId: "home" } });
    for (const status of ["proposed", "rejected", "active"]) {
      await db.allianceAction.create({
        data: {
          allianceId: alliance.id,
          actionType: "joint_statement",
          title: status,
          proposedBy: "home",
          status,
        },
      });
    }
    const dashboard = (ctx: MockCallerContext) =>
      policies(ctx).getAllianceDashboard({ allianceId: alliance.id });
    expect(await dashboard(as(tess))).toMatchObject({
      actions: [{ title: "active" }],
      pendingActions: 0,
    });
    expect((await dashboard(as(lena))).actions).toHaveLength(3);
  });
});

describe("private and secret alliances", () => {
  const policies = createCallerFactory(diplomaticPoliciesRouter);
  /** A pact of home and rival; `third` is only invited. */
  const pact = async (visibility: string) => {
    const alliance = await db.alliance.create({ data: { name: visibility, visibility } });
    for (const [countryId, isActive] of [
      ["home", true],
      ["rival", true],
      ["third", false],
    ] as const) {
      await db.allianceMember.create({
        data: {
          allianceId: alliance.id,
          countryId,
          isActive,
          status: isActive ? "active" : "invited",
        },
      });
    }
    return alliance.id;
  };

  it("show to their members and admins only", async () => {
    const ids = [await pact("public"), await pact("private"), await pact("secret")];
    const seen = async (ctx: () => MockCallerContext) => {
      const listed = await policies(ctx()).getAlliances({ countryId: "home" });
      const opened = await Promise.allSettled(
        ids.map((allianceId) => policies(ctx()).getAllianceDashboard({ allianceId }))
      );
      return [listed.map((a) => a.name).sort(), opened.map((o) => o.status === "fulfilled")];
    };
    for (const outsider of [visitor, () => as(tess)]) {
      expect(await seen(outsider)).toEqual([["public"], [true, false, false]]);
    }
    for (const insider of [() => as(lena), () => as(otto), admin]) {
      expect(await seen(insider)).toEqual([
        ["private", "public", "secret"],
        [true, true, true],
      ]);
    }
    await expect(
      policies(as(tess)).getAllianceDashboard({ allianceId: ids[2]! })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("are founded without news", async () => {
    const news = jest.spyOn(newsGenerator, "generateDiplomaticNews").mockResolvedValue("post");
    const found = (name: string, visibility: "public" | "secret") =>
      policies(as(lena)).createAlliance({ name, type: "military", visibility });
    await found("Hush", "secret");
    expect(news).not.toHaveBeenCalled();
    await found("Loud", "public");
    expect(news).toHaveBeenCalledTimes(1);
  });

  it("leave their wording off the sanctions they open", async () => {
    const reasonOf = async (visibility: string) => {
      const allianceId = await pact(visibility);
      const { id } = await policies(as(lena)).proposeAllianceAction({
        allianceId,
        actionType: "collective_sanction",
        targetId: "third",
        title: "Pact business",
      });
      for (const member of [lena, otto]) {
        await policies(as(member)).voteOnAllianceAction({ actionId: id, vote: "for" });
      }
      const opened = await db.foreignPolicyAction.findMany({ where: { targetId: "third" } });
      await db.foreignPolicyAction.deleteMany({});
      return opened.map((a) => [a.reason, a.description]);
    };
    const open = ["Alliance action: Pact business", null];
    expect(await reasonOf("public")).toEqual([open, open]);
    expect(await reasonOf("secret")).toEqual([
      [null, null],
      [null, null],
    ]);
  });
});

describe("drafts and private documents", () => {
  it("a draft blurb prompt is not found", async () => {
    for (const [slug, status] of [
      ["draft", "DRAFT"],
      ["live", "ACTIVE"],
    ] as const) {
      await db.blurbPrompt.create({
        data: { slug, status, title: slug, question: "Q?", createdBy: "lena" },
      });
    }
    const browse = createCallerFactory(blurbsBrowseRouter);
    await expect(browse(visitor()).getPrompt({ slug: "draft" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(browse(visitor()).getPrompt({ slug: "live" })).resolves.toMatchObject({
      slug: "live",
    });
  });

  it("a blurb response links to pages, never to a script", async () => {
    const prompt = await db.blurbPrompt.create({
      data: { slug: "links", status: "ACTIVE", title: "L", question: "Q?", createdBy: "lena" },
    });
    const respond = (url: string) =>
      createCallerFactory(blurbsRespondRouter)(as(lena)).submitResponse({
        promptId: prompt.id,
        content: "Hello",
        linkedArticles: [{ title: "Page", url }],
      });
    await expect(respond("javascript:alert(1)")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(respond("/wiki/Home?source=ixwiki")).resolves.toBeDefined();
  });

  it("a public ThinkTank shows outsiders only its public documents", async () => {
    const group = await db.thinktankGroup.create({
      data: { name: "Tank", createdBy: "lena-clerk" },
    });
    await db.thinktankMember.create({ data: { groupId: group.id, userId: "lena-clerk" } });
    for (const isPublic of [true, false]) {
      await db.collaborativeDoc.create({
        data: { groupId: group.id, title: String(isPublic), createdBy: "lena-clerk", isPublic },
      });
    }
    const documents = (ctx: MockCallerContext) =>
      createCallerFactory(thinkpagesThinktanksRouter)(ctx).getThinktankDocuments({
        groupId: group.id,
      });
    expect((await documents(as(tess))).map((d) => d.title)).toEqual(["true"]);
    expect(await documents(as(lena))).toHaveLength(2);
  });
});
