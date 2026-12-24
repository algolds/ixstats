import type { ClimateKey } from "~/lib/maps/realm-map-settings";
import { fitMonths, misfitReason, stretchOf, textbookYear } from "~/lib/worldgen/climate-fit";
import {
  classifyMonths,
  meetsRule,
  zoneRuleOf,
  type ClimateSystem,
  type ZoneRule,
} from "~/lib/worldgen/climate-rules";

const TREWARTHA = ["Ar", "Aw", "Bw", "Bs", "Cs", "Cf", "Do", "Dc", "E", "Ft", "Fi"];
const KOPPEN = [
  ..."Af Am Aw BWh BWk BSh BSk Csa Csb Csc Cwa Cwb Cwc Cfa Cfb Cfc".split(" "),
  ..."Dsa Dsb Dsc Dsd Dwa Dwb Dwc Dwd Dfa Dfb Dfc Dfd ET EF".split(" "),
];
const rulesOf = (system: ClimateSystem, codes: string[]): [ClimateSystem, string][] =>
  codes.map((code) => [system, code]);
const all = [...rulesOf("trewartha", TREWARTHA), ...rulesOf("koppen", KOPPEN)];

const keyOf = (system: string, codes: string[]): ClimateKey => ({
  system,
  zones: codes.map((code) => ({ code, name: code, color: "#123456" })),
});

describe("textbookYear", () => {
  it.each(all)("of %s %s meets its own rule in both hemispheres", (system, code) => {
    for (const southern of [false, true]) {
      const year = textbookYear({ system, code }, southern);
      expect(classifyMonths(system, year.temps, year.rains, southern)).toBe(code);
    }
  });

  it("peaks in July in the north and January in the south", () => {
    const rule: ZoneRule = { system: "trewartha", code: "Dc" };
    const north = textbookYear(rule, false).temps;
    const south = textbookYear(rule, true).temps;
    expect(north.indexOf(Math.max(...north))).toBe(6);
    expect(south.indexOf(Math.max(...south))).toBe(0);
  });
});

describe("classifyMonths", () => {
  const flat = (value: number) => new Array<number>(12).fill(value);

  it("reads the summer half by hemisphere", () => {
    // Warm April to September, rain only October to March: dry summers in the north, wet in the south
    const temps = [9, 10, 12, 15, 19, 23, 26, 25, 22, 18, 13, 10];
    const rains = [120, 110, 100, 10, 5, 2, 1, 2, 10, 90, 110, 120];
    expect(classifyMonths("koppen", temps, rains, false)).toBe("Csa");
    const shifted = [...temps.slice(6), ...temps.slice(0, 6)];
    const wet = [...rains.slice(6), ...rains.slice(0, 6)];
    expect(classifyMonths("koppen", shifted, wet, true)).toBe("Csa");
  });

  it("calls a rainless place desert, not an error", () => {
    expect(classifyMonths("trewartha", flat(20), flat(0), false)).toBe("Bw");
    expect(classifyMonths("koppen", flat(20), flat(0), false)).toBe("BWh");
  });
});

describe("meetsRule", () => {
  it("a two-letter key code is met by any of its subtypes", () => {
    const year = textbookYear({ system: "koppen", code: "BWh" }, false);
    expect(meetsRule({ system: "koppen", code: "BW" }, year.temps, year.rains, false)).toBe(true);
    expect(meetsRule({ system: "koppen", code: "BS" }, year.temps, year.rains, false)).toBe(false);
    const fitted = fitMonths({ system: "koppen", code: "BW" }, year.temps, year.rains, false);
    expect(stretchOf(fitted)).toBe(0);
  });
});

describe("fitMonths", () => {
  it.each(all)("fits the textbook %s %s year to every other zone of its system", (system, code) => {
    const codes = system === "trewartha" ? TREWARTHA : KOPPEN;
    for (const southern of [false, true]) {
      const year = textbookYear({ system, code }, southern);
      for (const other of codes) {
        const target = { system, code: other };
        const fitted = fitMonths(target, year.temps, year.rains, southern);
        expect(meetsRule(target, fitted.temps, fitted.rains, southern)).toBe(true);
      }
    }
  });

  it("uses the smallest blend that meets the rule", () => {
    const rule: ZoneRule = { system: "trewartha", code: "Ar" };
    const from = textbookYear({ system: "trewartha", code: "Bw" }, false);
    const goal = textbookYear(rule, false);
    const fitted = fitMonths(rule, from.temps, from.rains, false);
    const total = Math.round(stretchOf(fitted) * 20);
    expect(total).toBeGreaterThan(0);
    for (let sum = 0; sum < total; sum++) {
      for (let t = Math.max(0, sum - 20); t <= Math.min(sum, 20); t++) {
        const temps = from.temps.map((v, m) => v + (goal.temps[m]! - v) * (t / 20));
        const rains = from.rains.map((v, m) => v + (goal.rains[m]! - v) * ((sum - t) / 20));
        expect(meetsRule(rule, temps, rains, false)).toBe(false);
      }
    }
  });

  it("leaves months that already fit untouched", () => {
    const temps = [1.3, 2.7, 6.1, 10.2, 14.4, 17.9, 19.6, 19.1, 15.8, 11.3, 6.2, 2.4];
    const rains = [70, 61, 63, 55, 62, 66, 71, 74, 68, 77, 80, 79];
    const fitted = fitMonths({ system: "trewartha", code: "Do" }, temps, rains, false);
    expect(fitted).toMatchObject({ temperatureBlend: 0, rainBlend: 0 });
    expect([...fitted.temps]).toEqual(temps);
    expect([...fitted.rains]).toEqual(rains);
  });

  it("returns the months unchanged where no rule is drawn", () => {
    const year = textbookYear({ system: "trewartha", code: "Cf" }, false);
    const fitted = fitMonths(null, year.temps, year.rains, false);
    expect(fitted).toEqual({ ...year, temperatureBlend: 0, rainBlend: 0 });
  });
});

describe("zoneRuleOf", () => {
  const koppenKey = keyOf("Köppen", ["Aw/As", "Cfb", "BW", "H"]);

  it("reads Ixnay's fill colours, Eurth's Köppen key and a generated feature's code", () => {
    expect(zoneRuleOf(undefined, { fill: "#669900" })).toEqual({
      system: "trewartha",
      code: "Cs",
    });
    expect(zoneRuleOf(koppenKey, { climateId: "Aw/As" })).toEqual({ system: "koppen", code: "Aw" });
    expect(zoneRuleOf(koppenKey, { climateId: "BW" })).toEqual({ system: "koppen", code: "BW" });
    expect(zoneRuleOf(undefined, { code: "Do", fill: "#000000" })).toEqual({
      system: "trewartha",
      code: "Do",
    });
  });

  it("takes a key with any Trewartha-only code as Trewartha", () => {
    const key = keyOf("Custom", ["Cf", "Do"]);
    expect(zoneRuleOf(key, { climateId: "Cf" })).toEqual({ system: "trewartha", code: "Cf" });
  });

  it("gives no rule for highland, unknown codes or nothing", () => {
    expect(zoneRuleOf(undefined, { code: "H" })).toBeNull();
    expect(zoneRuleOf(koppenKey, { climateId: "H" })).toBeNull();
    expect(zoneRuleOf(keyOf("Invented", ["XX"]), { climateId: "XX" })).toBeNull();
    expect(zoneRuleOf(undefined, null)).toBeNull();
  });
});

describe("misfitReason", () => {
  const reason = (code: string, temps: ArrayLike<number>, rains: ArrayLike<number>) =>
    misfitReason(temps, rains, fitMonths({ system: "trewartha", code }, temps, rains, false));
  const year = (code: string) => textbookYear({ system: "trewartha", code }, false);

  it("names why a place was listed", () => {
    const desert = year("Bw");
    const jungle = year("Ar");
    expect(reason("Bw", desert.temps, jungle.rains)).toBe("wetter");
    expect(reason("Ar", jungle.temps, desert.rains)).toBe("drier");
    const oceanic = year("Do");
    expect(
      reason(
        "Do",
        oceanic.temps.map((t) => t + 9),
        oceanic.rains
      )
    ).toBe("warmer");
    expect(
      reason(
        "Do",
        oceanic.temps.map((t) => t - 9),
        oceanic.rains
      )
    ).toBe("colder");
    // The right yearly rain in the wrong half of the year
    const dry = year("Cs");
    expect(
      reason("Cs", dry.temps, textbookYear({ system: "trewartha", code: "Cs" }, true).rains)
    ).toBe("seasons");
  });
});
