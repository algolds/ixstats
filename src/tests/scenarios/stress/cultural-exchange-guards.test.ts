/** @jest-environment node */
/**
 * Stress findings C-22..C-24 on cultural exchanges: a blank title, an unparseable date (HTTP 500) and an end before the
 * start were accepted; a javascript: artifact link was stored (it renders as a link and image); a cancelled exchange
 * could still be edited, and two concurrent cancels both applied the penalties.
 */
let mockDb: unknown;
jest.mock("~/server/db", () => ({
  get db() {
    return mockDb;
  },
}));
jest.mock("~/lib/notifications/api", () => ({ notificationAPI: { create: jest.fn() } }));
jest.mock("~/lib/diplomacy/news-generator", () => ({
  generateDiplomaticNews: jest.fn(async () => null),
}));

import { advanceCulturalExchanges, hostNowFrom } from "~/lib/diplomacy/cultural-exchange-lifecycle";
import { IxTime } from "~/lib/ixtime";
import { diplomaticCulturalRouter } from "~/server/api/routers/diplomacy/cultural";
import { createMemoryPrisma, type MemoryPrisma } from "~/tests/helpers/memory-prisma";
import { addIxnay, addNation, addOwner, asOwner } from "~/tests/helpers/nation-world";

const NOW = Date.UTC(2043, 0, 15);
let db: MemoryPrisma;
let caller: ReturnType<typeof diplomaticCulturalRouter.createCaller>;

beforeEach(async () => {
  jest.spyOn(console, "error").mockImplementation(() => undefined);
  IxTime.setMultiplierOverride(0);
  IxTime.setTimeOverride(NOW);
  db = createMemoryPrisma();
  mockDb = db;
  await addIxnay(db as never);
  await addNation(db as never, {
    id: "home",
    name: "Home",
    baselineDate: new Date(NOW - 365 * 86_400_000),
  });
  caller = diplomaticCulturalRouter.createCaller(
    asOwner(db as never, await addOwner(db as never, "lena", "home"))
  );
});
afterEach(() => {
  IxTime.clearMultiplierOverride();
  IxTime.clearTimeOverride();
  jest.restoreAllMocks();
});

const create = (over: Record<string, string> = {}) =>
  caller.createCulturalExchange({
    title: "Home Fest",
    type: "festival",
    description: "A festival",
    hostCountryId: "home",
    startDate: "2043-02-01",
    endDate: "2043-03-01",
    autoCreateMissions: false,
    ...over,
  });

it("refuses a blank title, an unparseable date and an end before the start", async () => {
  await expect(create({ title: "  " })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(create({ startDate: "not a date" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(create({ startDate: "2043-03-01", endDate: "2043-02-01" })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
});

it("refuses one already over on the realm's calendar, whose missions would pay out at once", async () => {
  await expect(create({ startDate: "2020-01-01", endDate: "2020-01-02" })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: expect.stringMatching(/must end today or later/),
  });
});

it("refuses a javascript: artifact link", async () => {
  const { id } = await create();
  await expect(
    caller.uploadCulturalArtifact({
      exchangeId: id,
      type: "photo",
      title: "pic",
      fileUrl: "javascript:alert(1)",
      contributor: "Lena",
    })
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
});

it("cancels once under concurrent cancels and refuses to edit a cancelled exchange", async () => {
  const { id } = await create();
  const results = await Promise.allSettled(
    [1, 2].map(() => caller.cancelCulturalExchange({ exchangeId: id }))
  );
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  await expect(
    caller.updateCulturalExchange({ exchangeId: id, title: "Renamed", description: "After" })
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
});

it("caps the open exchanges a nation hosts, even when created at once", async () => {
  const results = await Promise.allSettled([1, 2, 3, 4, 5].map(() => create()));
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
  const [first] = await db.culturalExchange.findMany({ select: { id: true } });
  await caller.cancelCulturalExchange({ exchangeId: first!.id });
  await expect(create()).resolves.toMatchObject({ hostCountryName: "Home" });
});

it("runs on the host realm's calendar, and its last day is the end date", async () => {
  const { id } = await create();
  const at = async (day: string) => {
    IxTime.setTimeOverride(Date.parse(day));
    await advanceCulturalExchanges(db as never, hostNowFrom(db as never));
    return (await db.culturalExchange.findUniqueOrThrow({ where: { id } })).status;
  };
  expect(await at("2043-01-31T12:00:00Z")).toBe("planning");
  expect(await at("2043-02-01T00:00:00Z")).toBe("active");
  expect(await at("2043-03-01T23:00:00Z")).toBe("active");
  expect(await at("2043-03-02T00:00:00Z")).toBe("completed");
});
