import { computeGdpStats, type GdpPoint } from "./gdp-details";

const YEAR = 365.25 * 24 * 60 * 60 * 1000;
const point = (years: number, trillions: number, growth = 1.5): GdpPoint => ({
  date: "",
  timestamp: years * YEAR,
  totalGdp: trillions,
  gdpPerCapita: undefined,
  gdpGrowth: growth,
});

describe("computeGdpStats", () => {
  it("reads growth and the largest decline from the recorded GDP", () => {
    const stats = computeGdpStats([point(0, 50), point(0.5, 52), point(1, 45), point(2, 55)])!;
    expect(stats.totalGrowth).toBeCloseTo(10, 6);
    expect(stats.avgGrowth).toBeCloseTo((Math.sqrt(1.1) - 1) * 100, 6);
    expect(stats.largestDecline).toBeCloseTo((7 / 52) * 100, 6);
    expect(stats.maxGdp).toBe(55);
  });

  it("does not annualise a span under a quarter, and a lone point has no growth", () => {
    expect(computeGdpStats([point(0, 50), point(0.1, 51)])!.avgGrowth).toBeNull();
    const lone = computeGdpStats([point(0, 50)])!;
    expect(lone.totalGrowth).toBeNull();
    expect(lone.volatility).toBeNull();
    expect(computeGdpStats([])).toBeNull();
  });
});
