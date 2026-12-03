import { effectiveGrowthOf, totalGdpGrowth } from "./effective-growth";

describe("effective growth", () => {
  it("reads the latest realised rate before the static input", () => {
    expect(
      effectiveGrowthOf({ adjustedGdpGrowth: 0.038, historicalData: [{ gdpGrowthRate: 0.015 }] })
    ).toBe(0.015);
    expect(effectiveGrowthOf({ adjustedGdpGrowth: 0.038, historicalData: [] })).toBe(0.038);
  });

  it("compounds GDP per capita growth with population growth", () => {
    expect(totalGdpGrowth(0.015, 0.005)).toBeCloseTo(0.020075, 6);
    expect(totalGdpGrowth(0.015, null)).toBeCloseTo(0.015, 6);
    expect(totalGdpGrowth(null, 0.005)).toBeNull();
  });
});
