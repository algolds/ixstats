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
const JUN = 5;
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
  // Under a tenth of the wettest summer month both times: only which half has the driest month differs
  [
    "winter driest month under the summer's",
    "Cwb",
    even(15),
    inMonth(inMonth(halves(30, 100), JUL, 500), JUN, 31),
  ],
  [
    "winter driest month over the summer's",
    "Cfb",
    even(15),
    inMonth(inMonth(halves(30, 100), JUL, 500), JUN, 29),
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

  const blend = (from: ArrayLike<number>, to: ArrayLike<number>, by: number) =>
    Array.from(from, (v, m) => v * (1 - by) + to[m]! * by);
  const yearly = (months: ArrayLike<number>) => Array.from(months).reduce((sum, v) => sum + v, 0);
  const trewartha = (code: string): ZoneRule => ({ system: "trewartha", code });
  const textbook = (code: string) => textbookYear(trewartha(code), false);

  it.each(["Cf", "Do", "Aw", "Bs", "Bw"])(
    "keeps wetter and drier ground in order inside a %s zone",
    (code) => {
      const goal = textbook(code);
      let before = { model: 0, fitted: 0 };
      for (let model = 0; model <= 1500; model += 20) {
        const fitted = yearly(
          fitMonths(trewartha(code), goal.temps, even(model / 12), false).rains
        );
        // A year bent only to the zone's edge is rounded up to the next step of 1/20, so it may
        // overshoot the edge by less than one step of its distance from the textbook year
        const step = Math.abs(yearly(goal.rains) - before.model) / 20;
        if (model > 0) expect(fitted).toBeGreaterThanOrEqual(before.fitted - step);
        before = { model, fitted };
      }
    }
  );

  it("takes the rain 60% of the way even where the months already fit", () => {
    const temps = [1.3, 2.7, 6.1, 10.2, 14.4, 17.9, 19.6, 19.1, 15.8, 11.3, 6.2, 2.4];
    const rains = [70, 61, 63, 55, 62, 66, 71, 74, 68, 77, 80, 79];
    const fitted = fitMonths(trewartha("Do"), temps, rains, false);
    expect(fitted).toMatchObject({ temperatureBlend: 0, rainBlend: 0 });
    expect(stretchOf(fitted)).toBe(0);
    expect([...fitted.temps]).toEqual(temps);
    expect([...fitted.rains]).toEqual(blend(rains, textbook("Do").rains, 0.6));
  });

  it("uses a smallest rain blend above 60% as it is", () => {
    const goal = textbook("Bw");
    const fitted = fitMonths(trewartha("Bw"), goal.temps, even(200), false);
    expect(fitted.rainBlend).toBeGreaterThan(0.6);
    expect([...fitted.rains]).toEqual(blend(even(200), goal.rains, fitted.rainBlend));
  });

  it("goes on to the first step past 60% that meets the rule", () => {
    const rule = trewartha("Aw");
    const goal = textbook("Aw");
    // Warm enough already, with 900 mm that falls in winter: at 60% the two seasons cancel out
    const temps = textbook("Ar").temps.map((t) => t - 6);
    const rains = textbook("Cs").rains.map((r) => r * 1.5);
    const fitted = fitMonths(rule, temps, rains, false);
    expect(meetsRule(rule, temps, blend(rains, goal.rains, 0.6), false)).toBe(false);
    expect(meetsRule(rule, temps, blend(rains, goal.rains, 0.65), false)).toBe(false);
    expect([...fitted.rains]).toEqual(blend(rains, goal.rains, 0.7));
    expect(stretchOf(fitted)).toBe(0);
  });

  it("takes the step nearest 60% below it where none from 60% on meets the rule", () => {
    // A cool steppe: its dry line is so low that the textbook's rain soon passes it
    const rule = trewartha("Bs");
    const goal = textbook("Bs");
    const temps = textbook("Cs").temps.map((t) => t - 6);
    const fitted = fitMonths(rule, temps, even(25), false);
    expect(fitted).toMatchObject({ temperatureBlend: 0, rainBlend: 0 });
    expect(meetsRule(rule, temps, blend(even(25), goal.rains, 0.3), false)).toBe(false);
    expect([...fitted.rains]).toEqual(blend(even(25), goal.rains, 0.25));
    expect(meetsRule(rule, fitted.temps, fitted.rains, false)).toBe(true);
  });

  it("bends the temperature no further than the smallest blend", () => {
    const goal = textbook("Cf");
    const cold = Array.from(goal.temps, (t) => t - 12);
    const fitted = fitMonths(trewartha("Cf"), cold, even(5), false);
    expect(fitted.temperatureBlend).toBeGreaterThan(0);
    expect([...fitted.temps]).toEqual(blend(cold, goal.temps, fitted.temperatureBlend));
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
  const rule = (code: string): ZoneRule => ({ system: "trewartha", code });
  const year = (code: string, southern = false) => textbookYear(rule(code), southern);
  const reason = (
    code: string,
    temps: ArrayLike<number>,
    rains: ArrayLike<number>,
    southern = false
  ) =>
    misfitReason(rule(code), temps, rains, southern, fitMonths(rule(code), temps, rains, southern));
  const shifted = (temps: ArrayLike<number>, by: number) => Array.from(temps, (t) => t + by);

  it("says wetter or drier where the yearly rain is wrong", () => {
    const desert = year("Bw");
    const jungle = year("Ar");
    expect(reason("Bw", desert.temps, jungle.rains)).toBe("wetter");
    expect(reason("Ar", jungle.temps, desert.rains)).toBe("drier");
  });

  it("says warmer or colder where the temperature is wrong", () => {
    const oceanic = year("Do");
    expect(reason("Do", shifted(oceanic.temps, 9), oceanic.rains)).toBe("warmer");
    expect(reason("Do", shifted(oceanic.temps, -9), oceanic.rains)).toBe("colder");
  });

  it("says seasons where the yearly rain would do in the right months", () => {
    // 750 mm where the zone's textbook has 600, but in summer instead of winter, in either hemisphere
    for (const southern of [false, true]) {
      const rains = year("Cs", !southern).rains.map((r) => r * 1.25);
      expect(reason("Cs", year("Cs", southern).temps, rains, southern)).toBe("seasons");
    }
  });

  it("says drier, not warmer, where the rain is under half of what the zone needs", () => {
    // A hot place with 72 mm drawn as oceanic: the temperature has to bend more than the rain
    expect(reason("Do", shifted(year("Do").temps, 9.5), even(6))).toBe("drier");
  });

  it("does not blame the rain where it met the zone as it was", () => {
    // A tundra takes any rain: 96 mm is under half of the fitted rain, but only the warmth is wrong
    expect(reason("Ft", shifted(year("Ft").temps, 12), even(8))).toBe("warmer");
  });

  const koppen = (code: string): ZoneRule => ({ system: "koppen", code });
  const judged = (zone: ZoneRule, temps: ArrayLike<number>, rains: ArrayLike<number>) => {
    const fitted = fitMonths(zone, temps, rains, false);
    const { temperatureBlend, rainBlend } = fitted;
    return { temperatureBlend, rainBlend, why: misfitReason(zone, temps, rains, false, fitted) };
  };

  it("says colder, not seasons, where the rain is close to what the zone needs", () => {
    // 562 mm where 548 would do, and 18 °C too cold
    expect(judged(rule("Bs"), shifted(year("Bs").temps, -18), even(562 / 12))).toEqual({
      temperatureBlend: 1,
      rainBlend: 0.1,
      why: "colder",
    });
  });

  it("says colder, not drier, where the zone's edge needs under a third more rain", () => {
    // 136 mm where 157 would do, though the fitted year has 384
    const temps = shifted(textbookYear(koppen("Dfc"), false).temps, -12);
    expect(judged(koppen("Dfc"), temps, even(136 / 12))).toEqual({
      temperatureBlend: 0.75,
      rainBlend: 0.05,
      why: "colder",
    });
  });

  it("says warmer where the temperature bent far more than the rain", () => {
    // A place on Eurth's map: dry summers under a humid zone, and 7 °C too warm
    const temps = [9.3, 9.2, 11.2, 14.7, 18.8, 22.4, 24.5, 24.6, 22.6, 19.1, 15, 11.4];
    const rains = [151, 151, 135, 104, 65, 37, 26, 26, 37, 66, 104, 136];
    expect(judged(koppen("Dfa"), temps, rains)).toEqual({
      temperatureBlend: 0.7,
      rainBlend: 0.3,
      why: "warmer",
    });
  });

  it("names the temperature, not the rain, where it is over 10 °C off", () => {
    // An ice cap's 120 mm, about 39 °C too cold for the rainforest drawn there
    const temps = shifted(year("Ar").temps, -39);
    expect(reason("Ar", temps, even(10))).toBe("colder");
  });

  /** A fit made by hand, to reach each limit exactly. */
  const listed = (
    code: string,
    temps: number,
    rains: number,
    blends: { temperatureBlend: number; rainBlend: number }
  ) =>
    misfitReason(rule(code), even(temps), even(rains), false, {
      temps: Float64Array.from(even(10)),
      rains: Float64Array.from(even(100)),
      ...blends,
    });

  it("finds no timing in a year of under 10 mm", () => {
    expect(listed("Bw", 10, 0.5, { temperatureBlend: 0, rainBlend: 0.5 })).toBe("drier");
  });

  it("counts temperature only past 1 °C", () => {
    const heatBent = { temperatureBlend: 0.5, rainBlend: 0 };
    expect(listed("Cf", 11, 100, heatBent)).toBe("seasons");
    expect(listed("Cf", 11.1, 100, heatBent)).toBe("warmer");
    expect(listed("Cf", 9, 100, heatBent)).toBe("seasons");
    expect(listed("Cf", 8.9, 100, heatBent)).toBe("colder");
  });

  it("lets the temperature outrank the rain only past 10 °C and an equal blend", () => {
    const even50 = { temperatureBlend: 0.5, rainBlend: 0.5 };
    expect(listed("Bw", 20, 200, even50)).toBe("wetter");
    expect(listed("Bw", 20.1, 200, even50)).toBe("warmer");
    expect(listed("Bw", -0.1, 200, even50)).toBe("colder");
    expect(listed("Bw", 30, 200, { temperatureBlend: 0.4, rainBlend: 0.5 })).toBe("wetter");
  });

  it("blames the rain where the temperature moved no more than 1 °C", () => {
    const heatBent = { temperatureBlend: 0.3, rainBlend: 0.2 };
    expect(listed("Bw", 11, 200, heatBent)).toBe("wetter");
    expect(listed("Bw", 11.1, 200, heatBent)).toBe("warmer");
  });

  it("names the rain first when both blends are equal", () => {
    expect(listed("Bw", 20, 200, { temperatureBlend: 0.2, rainBlend: 0.2 })).toBe("wetter");
    expect(listed("Bw", 20, 200, { temperatureBlend: 0.25, rainBlend: 0.2 })).toBe("warmer");
  });
});
