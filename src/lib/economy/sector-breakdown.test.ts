import { parseSectorBreakdown } from "./sector-breakdown";

describe("parseSectorBreakdown", () => {
  it("reads the builder's array and a flat record of shares", () => {
    expect(parseSectorBreakdown([{ name: "Agriculture", gdp: 3.4 }])).toEqual([
      { name: "Agriculture", share: 3.4 },
    ]);
    expect(parseSectorBreakdown('{"services":58,"industry":42}')).toEqual([
      { name: "services", share: 58 },
      { name: "industry", share: 42 },
    ]);
  });

  it("never reads the profile object's totals as a sector", () => {
    const profile = {
      economicModel: "Mixed Economy",
      primarySectors: [],
      totalGDP: 45297793238523.98,
      gdpCurrency: "USD",
    };
    expect(parseSectorBreakdown(profile)).toEqual([]);
  });
});
