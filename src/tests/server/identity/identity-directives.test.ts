/** @jest-environment node */
/** A passport is public: it lists a nation's declared directives, never its drafts or abandoned ones. */
jest.mock("~/server/db", () => ({ db: { intent: { findMany: jest.fn(async () => []) } } }));

import { db } from "~/server/db";
import { loadDirectives } from "~/server/modules/identity/identity.loaders";

it("asks for active and completed directives only", async () => {
  await loadDirectives(["c1"]);
  expect(db.intent.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: {
        countryId: { in: ["c1"] },
        status: { in: ["active", "completed"] },
        tier: { not: "proposed" },
      },
    })
  );
});
