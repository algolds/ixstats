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

  it("prints every number", () => {
    for (const value of [4210, 3157, 75, 1101, 207, 64, 30, 4, 3950, 771, 12, 33, 1, 7, 58]) {
      expect(report).toContain(String(value));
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
