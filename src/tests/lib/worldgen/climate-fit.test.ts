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

/** A northern year: one value October to March, another April to September. */
const halves = (winter: number, summer: number) =>
  Array.from({ length: 12 }, (_, m) => (m >= 3 && m <= 8 ? summer : winter));
const even = (value: number) => halves(value, value);
/** The year with its first `count` months (from January, the winter half) or one month replaced. */
const first = (year: number[], count: number, value: number) =>
  year.map((v, m) => (m < count ? value : v));
const inMonth = (year: number[], month: number, value: number) =>
  year.map((v, m) => (m === month ? value : v));
const warmFor = (months: number, cold: number) => first(even(cold), months, 15);
const JAN = 0;
const JUL = 6;

type Cutoff = [name: string, code: string, temps: number[], rains: number[]];

const TREWARTHA_CUTOFFS: Cutoff[] = [
  ["warmest 0", "Fi", halves(-20, 0), even(100)],
  ["warmest above 0", "Ft", halves(-20, 0.1), even(100)],
  ["warmest under 10", "Ft", halves(-20, 9.9), even(100)],
  ["warmest 10", "Dc", halves(-20, 10), even(100)],
  ["3 warm months", "E", warmFor(3, -5), even(100)],
  ["4 warm months", "Dc", warmFor(4, -5), even(100)],
  // At 20 °C with even rain the dry line is 550 mm, and desert half of it
  ["under half the dry line", "Bw", even(20), even(22.75)],
  ["over half the dry line", "Bs", even(20), even(23)],
  ["under the dry line", "Bs", even(20), even(45.75)],
  ["over the dry line", "Aw", even(20), even(46)],
  ["coldest 18", "Ar", inMonth(even(25), JAN, 18), even(100)],
  ["coldest under 18", "Cf", inMonth(even(25), JAN, 17.9), even(100)],
  ["2 dry months", "Ar", even(25), first(even(100), 2, 59)],
  ["3 dry months", "Aw", even(25), first(even(100), 3, 59)],
  ["3 months of 60 mm", "Ar", even(25), first(even(100), 3, 60)],
  ["7 warm months", "Do", warmFor(7, 5), even(100)],
  ["8 warm months", "Cf", warmFor(8, 5), even(100)],
  ["coldest 0", "Dc", warmFor(7, 0), even(100)],
  ["coldest above 0", "Do", warmFor(7, 0.1), even(100)],
  ["driest summer month under 30", "Cs", even(15), inMonth(halves(100, 40), JUL, 29.9)],
  ["driest summer month 30", "Cf", even(15), inMonth(halves(100, 40), JUL, 30)],
  [
    "under a third of the wettest winter month",
    "Cs",
    even(15),
    inMonth(inMonth(halves(60, 70), JAN, 75), JUL, 24.9),
  ],
  [
    "a third of the wettest winter month",
    "Cf",
    even(15),
    inMonth(inMonth(halves(60, 70), JAN, 75), JUL, 25),
  ],
  ["889 mm a year", "Cs", even(15), inMonth(halves(100, 52), JUL, 29)],
  ["890 mm a year", "Cf", even(15), inMonth(inMonth(halves(100, 52), JUL, 29), 5, 53)],
];

const KOPPEN_CUTOFFS: Cutoff[] = [
  ["warmest 0", "EF", halves(-20, 0), even(100)],
  ["warmest above 0", "ET", halves(-20, 0.1), even(100)],
  ["warmest under 10", "ET", halves(-20, 9.9), even(100)],
  ["warmest 10", "Dfb", halves(-20, 10), even(100)],
  // At 20 °C the dry line is 400 mm, plus 280 with 70% of the rain in summer or 0 with 30%
  ["70% of rain in summer", "BSh", even(20), halves(30, 70)],
  ["under 70% in summer", "Aw", even(20), halves(31, 69)],
  ["30% of rain in summer", "Aw", even(20), halves(56, 24)],
  ["over 30% in summer", "BSh", even(20), halves(55, 25)],
  ["under half the dry line", "BWh", even(20), even(22.25)],
  ["over half the dry line", "BSh", even(20), even(23)],
  ["dry and a mean of 18", "BWh", even(18), even(10)],
  ["dry and a mean under 18", "BWk", even(17.9), even(10)],
  ["coldest 18", "Af", inMonth(even(25), JAN, 18), even(100)],
  ["coldest under 18", "Cfa", inMonth(even(25), JAN, 17.9), even(100)],
  ["driest month 60", "Af", even(25), inMonth(even(200), JAN, 60)],
  ["driest month under 60", "Am", even(25), inMonth(even(200), JAN, 59.9)],
  ["on the monsoon line", "Am", even(25), inMonth(even(180), JAN, 20)],
  ["under the monsoon line", "Aw", even(25), inMonth(inMonth(even(180), JAN, 20), JUL, 179)],
  ["coldest -3", "Dfb", inMonth(even(15), JAN, -3), even(100)],
  ["coldest above -3", "Cfb", inMonth(even(15), JAN, -2.9), even(100)],
  ["warmest 22", "Cfa", inMonth(even(12), JUL, 22), even(100)],
  ["warmest under 22", "Cfb", inMonth(even(12), JUL, 21.9), even(100)],
  ["4 warm months", "Cfb", warmFor(4, 5), even(100)],
  ["3 warm months", "Cfc", warmFor(3, 5), even(100)],
  ["coldest -38", "Dfc", warmFor(3, -38), even(100)],
  ["coldest under -38", "Dfd", warmFor(3, -38.1), even(100)],
  ["driest summer month under 40", "Csb", even(15), inMonth(halves(130, 100), JUL, 39.9)],
  ["driest summer month 40", "Cfb", even(15), inMonth(halves(130, 100), JUL, 40)],
  [
    "summer under a third of the wettest winter month",
    "Csb",
    even(15),
    inMonth(inMonth(halves(60, 100), JAN, 90), JUL, 29.9),
  ],
  [
    "summer a third of the wettest winter month",
    "Cfb",
    even(15),
    inMonth(inMonth(halves(60, 100), JAN, 90), JUL, 30),
  ],
  [
    "summer under the driest winter month",
    "Csb",
    even(15),
    inMonth(inMonth(halves(130, 100), JAN, 20), JUL, 19),
  ],
  [
    "summer as dry as winter",
    "Cfb",
    even(15),
    inMonth(inMonth(halves(130, 100), JAN, 20), JUL, 20),
  ],
  [
    "winter under a tenth of the wettest summer month",
    "Cwb",
    even(15),
    inMonth(inMonth(halves(30, 100), JUL, 200), JAN, 19.9),
  ],
  [
    "winter a tenth of the wettest summer month",
    "Cfb",
    even(15),
    inMonth(inMonth(halves(30, 100), JUL, 200), JAN, 20),
  ],
  // No rain at all has no rainy season: the dry line is 140 mm above twice the mean
  ["rainless and cold", "BWk", halves(-20, 12), even(0)],
];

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
    // The rain falls in the cool half, so dry summers; shifted six months it reads the same in the south
    const temps = [9, 10, 12, 15, 19, 23, 26, 25, 22, 18, 13, 10];
    const rains = [120, 110, 100, 10, 5, 2, 1, 2, 10, 90, 110, 120];
    expect(classifyMonths("koppen", temps, rains, false)).toBe("Csa");
    const shifted = [...temps.slice(6), ...temps.slice(0, 6)];
    const wet = [...rains.slice(6), ...rains.slice(0, 6)];
    expect(classifyMonths("koppen", shifted, wet, true)).toBe("Csa");
  });

  it.each(TREWARTHA_CUTOFFS)("Trewartha, %s: %s", (_name, code, temps, rains) => {
    expect(classifyMonths("trewartha", temps, rains, false)).toBe(code);
  });

  it.each(KOPPEN_CUTOFFS)("Köppen, %s: %s", (_name, code, temps, rains) => {
    expect(classifyMonths("koppen", temps, rains, false)).toBe(code);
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

  it("takes the smaller temperature blend when equal sums both meet the rule", () => {
    const rule: ZoneRule = { system: "trewartha", code: "Bw" };
    const from = textbookYear({ system: "trewartha", code: "E" }, false);
    const goal = textbookYear(rule, false);
    const fitted = fitMonths(rule, from.temps, from.rains, false);
    expect(fitted).toMatchObject({ temperatureBlend: 0.2, rainBlend: 0.95 });
    const temps = from.temps.map((v, m) => v * 0.75 + goal.temps[m]! * 0.25);
    const rains = from.rains.map((v, m) => v * 0.1 + goal.rains[m]! * 0.9);
    expect(meetsRule(rule, temps, rains, false)).toBe(true);
  });

  it("bends toward the subtype of a two-letter code whose mean is nearest", () => {
    const rule: ZoneRule = { system: "koppen", code: "BS" };
    const fitted = fitMonths(rule, even(8), even(50), false);
    expect(meetsRule(rule, fitted.temps, fitted.rains, false)).toBe(true);
    expect(classifyMonths("koppen", fitted.temps, fitted.rains, false)).toBe("BSk");
    // Between the model's 8 °C and the cold steppe's 10, nowhere near the hot steppe's 24
    const mean = fitted.temps.reduce((sum, t) => sum + t, 0) / 12;
    expect(mean).toBeGreaterThanOrEqual(8);
    expect(mean).toBeLessThanOrEqual(10);

    const hot = fitMonths(rule, even(27), even(100), false);
    expect(classifyMonths("koppen", hot.temps, hot.rains, false)).toBe("BSh");
  });

  it("leaves months that already fit untouched", () => {
    const temps = [1.3, 2.7, 6.1, 10.2, 14.4, 17.9, 19.6, 19.1, 15.8, 11.3, 6.2, 2.4];
    const rains = [70, 61, 63, 55, 62, 66, 71, 74, 68, 77, 80, 79];
    const fitted = fitMonths({ system: "trewartha", code: "Do" }, temps, rains, false);
    expect(fitted).toMatchObject({ temperatureBlend: 0, rainBlend: 0 });
    expect([...fitted.temps]).toEqual(temps);
    expect([...fitted.rains]).toEqual(rains);
  });

  const blend = (from: ArrayLike<number>, to: ArrayLike<number>, by: number) =>
    Array.from(from, (v, m) => v * (1 - by) + to[m]! * by);

  it("bends the rain twice as far as the smallest blend, and reports the smallest", () => {
    const rule: ZoneRule = { system: "trewartha", code: "Cf" };
    const goal = textbookYear(rule, false);
    const fitted = fitMonths(rule, goal.temps, even(5), false);
    // 0.4 is the least that gets this year out of the steppe
    expect(fitted).toMatchObject({ temperatureBlend: 0, rainBlend: 0.4 });
    expect(stretchOf(fitted)).toBe(0.4);
    expect(meetsRule(rule, goal.temps, blend(even(5), goal.rains, 0.35), false)).toBe(false);
    expect([...fitted.rains]).toEqual(blend(even(5), goal.rains, 0.8));
    expect(meetsRule(rule, fitted.temps, fitted.rains, false)).toBe(true);
  });

  it("keeps the smallest blend's rain where twice as far would leave the zone", () => {
    // A cool steppe: its dry line is so low that the textbook's rain soon crosses it
    const rule: ZoneRule = { system: "trewartha", code: "Bs" };
    const goal = textbookYear(rule, false);
    const temps = halves(-5, 15);
    const fitted = fitMonths(rule, temps, even(0), false);
    expect(fitted).toMatchObject({ temperatureBlend: 0, rainBlend: 0.3 });
    expect(meetsRule(rule, temps, blend(even(0), goal.rains, 0.6), false)).toBe(false);
    expect([...fitted.rains]).toEqual(blend(even(0), goal.rains, 0.3));
    expect(meetsRule(rule, fitted.temps, fitted.rains, false)).toBe(true);
  });

  it("goes no further than the textbook's rain", () => {
    const rule: ZoneRule = { system: "trewartha", code: "Bw" };
    const goal = textbookYear(rule, false);
    const fitted = fitMonths(rule, goal.temps, even(200), false);
    expect(fitted.rainBlend).toBeGreaterThan(0.5);
    expect([...fitted.rains]).toEqual([...goal.rains]);
  });

  it("bends the temperature no further than the smallest blend", () => {
    const rule: ZoneRule = { system: "trewartha", code: "Cf" };
    const goal = textbookYear(rule, false);
    const cold = Array.from(goal.temps, (t) => t - 12);
    const fitted = fitMonths(rule, cold, even(5), false);
    expect(fitted.temperatureBlend).toBeGreaterThan(0);
    expect(fitted.rainBlend).toBeGreaterThan(0);
    expect([...fitted.temps]).toEqual(blend(cold, goal.temps, fitted.temperatureBlend));
    expect([...fitted.rains]).toEqual(blend(even(5), goal.rains, 2 * fitted.rainBlend));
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

  const listed = (
    rains: number,
    temps: number,
    blends: { temperatureBlend: number; rainBlend: number }
  ) =>
    misfitReason(even(temps), even(rains), {
      temps: Float64Array.from(even(10)),
      rains: Float64Array.from(even(100)),
      ...blends,
    });

  it("counts rain only past 10% of the drawn zone's", () => {
    const rainBent = { temperatureBlend: 0, rainBlend: 0.5 };
    expect(listed(110, 10, rainBent)).toBe("seasons");
    expect(listed(111, 10, rainBent)).toBe("wetter");
    expect(listed(90, 10, rainBent)).toBe("seasons");
    expect(listed(89, 10, rainBent)).toBe("drier");
  });

  it("counts temperature only past 1 °C", () => {
    const heatBent = { temperatureBlend: 0.5, rainBlend: 0 };
    expect(listed(100, 11, heatBent)).toBe("seasons");
    expect(listed(100, 11.1, heatBent)).toBe("warmer");
    expect(listed(100, 9, heatBent)).toBe("seasons");
    expect(listed(100, 8.9, heatBent)).toBe("colder");
  });

  it("names the rain first when both blends are equal", () => {
    expect(listed(200, 20, { temperatureBlend: 0.2, rainBlend: 0.2 })).toBe("wetter");
    expect(listed(200, 20, { temperatureBlend: 0.25, rainBlend: 0.2 })).toBe("warmer");
  });
});
