import { money, moneyScale, percent, recorded } from "./recorded";

describe("analysis sheet figures", () => {
  it("reads 0 and missing as not recorded", () => {
    expect(recorded(0)).toBeNull();
    expect(recorded(undefined)).toBeNull();
    expect(percent(0)).toBe("–");
    expect(money(null)).toBe("–");
    expect(percent(38.24)).toBe("38.2%");
  });

  it("scales money so trillions stay trillions", () => {
    expect(moneyScale(17.7e12)).toEqual({ value: 17.7, suffix: " T" });
    expect(moneyScale(412e9)).toEqual({ value: 412, suffix: " B" });
    expect(moneyScale(0)).toEqual({ value: null, suffix: "" });
  });
});
