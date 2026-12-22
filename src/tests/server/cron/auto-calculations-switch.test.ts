/** @jest-environment node */
/** The scheduled recalculation obeys the "Auto calculations" switch; it is on until someone turns it off. */
const mockFindUnique = jest.fn();
const mockRun = jest.fn(async () => ({ updated: 3 }));
jest.mock("~/server/db", () => ({ db: { systemConfig: { findUnique: mockFindUnique } } }));
jest.mock("~/server/cron/stat-progression", () => ({ runStatProgression: mockRun }));
jest.mock("~/lib/statecraft/stability-store", () => ({
  refreshStoredInternalStability: async () => 0,
}));
jest.mock("~/lib/activity/hooks", () => ({ ActivityHooks: {} }));

import { CRON_JOBS } from "~/server/cron/jobs";

it.each([
  ["no stored setting", null, 1],
  ["on", { value: "true" }, 1],
  ["off", { value: "false" }, 0],
])("%s", async (_state, row, runs) => {
  mockRun.mockClear();
  mockFindUnique.mockResolvedValue(row);
  const run = await CRON_JOBS.find((job) => job.name === "stat-progression")!.load();
  await run();
  expect(mockRun).toHaveBeenCalledTimes(runs);
});
