/** @jest-environment node */
jest.mock("~/server/db", () => ({ db: {} }));

import { formatHealthReport, type HealthMetrics } from "../../../scripts/audit/lore-health";

const metrics: HealthMetrics = {
  linkCoverage: { pagesWithLinks: 4210, pagesCovered: 3157, percent: 75 },
  orphans: 1101,
  hubs: { total: 207, fewerThanFive: 64, none: 30 },
  tiers: { common_core: 4, canon: 3950, draft: 771, future: 12, non_canon: 33, unrecorded: 1 },
  pending: { owner: 7, steward: 58 },
  redTitles: [
    { title: "Saint's War", pages: 45 },
    { title: "Order of the Lantern", pages: 9 },
  ],
};

describe("formatHealthReport", () => {
  const report = formatHealthReport(metrics);

  it("names every metric", () => {
    for (const name of [
      "Link coverage",
      "Orphans",
      "Hubs with fewer than 5 inbound prose links",
      "Hubs with no inbound prose links",
      "Common Core",
      "Canon",
      "Draft",
      "Future",
      "Non-canon",
      "No tier record",
      "Pending for owners",
      "Pending for stewards",
      "Most-linked red titles",
    ]) {
      expect(report).toContain(name);
    }
  });

  it("prints every number against its metric", () => {
    for (const line of [
      "Link coverage: 75% (3157 of 4210 pages",
      "Orphans: 1101",
      "Hubs: 207",
      "Hubs with fewer than 5 inbound prose links: 64",
      "Hubs with no inbound prose links: 30",
      "Common Core: 4",
      "Canon: 3950",
      "Draft: 771",
      "Future: 12",
      "Non-canon: 33",
      "No tier record: 1",
      "Pending for owners: 7",
      "Pending for stewards: 58",
    ]) {
      expect(report.split("\n").some((row) => row.startsWith(line))).toBe(true);
    }
  });

  it("lists the red titles with their page counts, most linked first", () => {
    expect(report).toContain("Saint's War");
    expect(report).toContain("45");
    expect(report.indexOf("Saint's War")).toBeLessThan(report.indexOf("Order of the Lantern"));
  });

  it("says so when there are no red titles", () => {
    expect(formatHealthReport({ ...metrics, redTitles: [] })).toContain("none");
  });
});
