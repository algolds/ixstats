/** @jest-environment node */
// `jest` is deliberately NOT imported from "@jest/globals": the hoisted jest.mock() factories rely on the ambient global.
//
// The canon sub-router of `wikios` (lore groundwork, Task 7): thin procedures over the canon tier and why-chain
// services. The reader's loreContext carries the page's tier and why-chain and degrades rather than throws; the
// owner and steward actions validate their input and leave the rules to the service.
jest.mock("~/server/db", () => ({
  __esModule: true,
  db: {
    lorePageTier: { findUnique: jest.fn(), findMany: jest.fn() },
    user: { findUnique: jest.fn() },
    countryLoreAuthor: { findMany: jest.fn() },
  },
  isDatabaseReadOnly: true,
}));
jest.mock("~/lib/auth", () => ({
  __esModule: true,
  isSystemOwner: () => false,
  UserManagementService: jest.fn(),
}));
jest.mock("~/lib/auth/system-owner-constants", () => ({
  __esModule: true,
  isSystemOwner: () => false,
}));
jest.mock("~/lib/wiki-os/services/why-chain-service", () => ({
  __esModule: true,
  cachedWhyChain: jest.fn(),
}));

import { describe, it, expect, beforeEach, afterEach } from "@jest/globals";
import { createCallerFactory } from "~/server/api/trpc";
import { wikiosCanonRouter } from "~/server/api/routers/wikios/canon";
import { createMockRouterContext } from "~/tests/helpers/router-context";
import { db } from "~/server/db";
import { cachedWhyChain } from "~/lib/wiki-os/services/why-chain-service";

const mocked = {
  tierFind: db.lorePageTier.findUnique as unknown as jest.Mock,
  userFind: db.user.findUnique as unknown as jest.Mock,
  whyChain: cachedWhyChain as unknown as jest.Mock,
};

const createCaller = createCallerFactory(wikiosCanonRouter);
const signedIn = () =>
  createCaller(
    createMockRouterContext({
      auth: { userId: "clerk_1" },
      user: { id: "u1", clerkUserId: "clerk_1", role: { name: "user", level: 100 } },
    }) as never
  );
const anonymous = () => createCaller(createMockRouterContext({ auth: null, user: null }) as never);

const FOUND = {
  articleId: "a1",
  isHub: false,
  nations: [{ id: "n1", name: "Caphiria" }],
  chain: [{ title: "Caphiria" }, { title: "Culture of Caphiria" }],
};

let errorLog: jest.SpyInstance;
afterEach(() => errorLog.mockRestore());
beforeEach(() => {
  jest.clearAllMocks();
  errorLog = jest.spyOn(console, "error").mockImplementation(() => undefined);
  mocked.whyChain.mockResolvedValue(FOUND);
  mocked.tierFind.mockResolvedValue(null);
});

describe("loreContext", () => {
  it("is canon and not pending for a page with no tier row, and passes the why-chain through", async () => {
    const result = await anonymous().loreContext({ title: "Culture of Caphiria" });
    expect(result).toEqual({
      ...FOUND,
      tier: "canon",
      pending: false,
      pendingFrom: null,
      pendingTo: null,
    });
    expect(mocked.whyChain).toHaveBeenCalledWith("Culture of Caphiria");
  });

  it("reports the effective tier and whether a change is pending", async () => {
    mocked.tierFind.mockResolvedValue({
      baseTier: "draft",
      commonCoreRatified: true,
      pendingBaseTier: "canon",
      pendingCommonCore: null,
    });
    const result = await anonymous().loreContext({ title: "Culture of Caphiria" });
    expect(result.tier).toBe("common_core");
    expect(result.pending).toBe(true);
    expect(result).toMatchObject({ pendingFrom: "draft", pendingTo: "canon" });
  });

  it("says what a pending change would put in force", async () => {
    mocked.tierFind.mockResolvedValue({
      baseTier: "canon",
      commonCoreRatified: false,
      pendingBaseTier: "draft",
      pendingCommonCore: null,
    });
    const result = await anonymous().loreContext({ title: "Culture of Caphiria" });
    expect(result).toMatchObject({
      tier: "canon",
      pending: true,
      pendingFrom: "canon",
      pendingTo: "draft",
    });
  });

  it("degrades to no chain and canon when the why-chain search fails", async () => {
    mocked.whyChain.mockRejectedValue(new Error("search failed"));
    const result = await anonymous().loreContext({ title: "Culture of Caphiria" });
    expect(errorLog).toHaveBeenCalledWith(
      "[LoreContext] why-chain failed for",
      "Culture of Caphiria",
      "search failed"
    );
    expect(result).toEqual({
      articleId: null,
      isHub: false,
      nations: [],
      chain: null,
      tier: "canon",
      pending: false,
      pendingFrom: null,
      pendingTo: null,
    });
  });

  it("degrades to canon when the tier read fails", async () => {
    mocked.tierFind.mockRejectedValue(new Error("db down"));
    const result = await anonymous().loreContext({ title: "Culture of Caphiria" });
    expect(errorLog).toHaveBeenCalledWith(
      "[LoreContext] tier read failed for",
      "Culture of Caphiria",
      "db down"
    );
    expect(result).toEqual({
      ...FOUND,
      tier: "canon",
      pending: false,
      pendingFrom: null,
      pendingTo: null,
    });
  });

  it("validates the title length", async () => {
    await expect(anonymous().loreContext({ title: "" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(anonymous().loreContext({ title: "x".repeat(256) })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });
});

describe("tierQueue", () => {
  it("needs a signed-in user", async () => {
    await expect(anonymous().tierQueue()).rejects.toThrow(/sign in/);
  });
});

describe("rejectTier", () => {
  it("fails validation without a note", async () => {
    await expect(signedIn().rejectTier({ articleId: "a1" } as never)).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(
      signedIn().rejectTier({ articleId: "a1", note: "x".repeat(501) })
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });
});

describe("stewardRuleTier", () => {
  it("rejects a non-steward with FORBIDDEN", async () => {
    mocked.userFind.mockResolvedValue({
      clerkUserId: "clerk_1",
      role: { name: "user", level: 100, rolePermissions: [] },
    });
    await expect(
      signedIn().stewardRuleTier({ articleId: "a1", accept: true })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
