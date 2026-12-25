/**
 * The drawn map is law: bends a model's twelve months to meet the climate zone drawn there, by blending them toward a
 * textbook year of that zone: the temperature the least needed, the rain at least 60% of the way. Pure.
 */

import {
  KOPPEN_CODES,
  meetsRule,
  TREWARTHA_CODES,
  type Months,
  type ZoneRule,
} from "./climate-rules";

export interface FittedMonths {
  temps: Float64Array;
  rains: Float64Array;
  /** The smallest blends that meet the rule, which say how far the model and the zone disagree. */
  temperatureBlend: number;
  /** `rains` is usually blended further than this: see `bendRain`. */
  rainBlend: number;
}

/**
 * A textbook year: mean °C, swing (°C either side of the mean), yearly rain in mm, and the summer share of the
 * rain's own swing (-1 all in winter, 0 even, 1 all in summer).
 */
type Textbook = readonly [mean: number, swing: number, rain: number, summerShare: number];

const TEXTBOOK: {
  trewartha: Record<(typeof TREWARTHA_CODES)[number], Textbook>;
  koppen: Record<(typeof KOPPEN_CODES)[number], Textbook>;
} = {
  trewartha: {
    Ar: [26, 1, 2600, 0],
    Aw: [25, 2.5, 1300, 0.95],
    Bw: [24, 8, 60, 0],
    Bs: [20, 9, 420, 0.2],
    Cs: [16, 7, 600, -0.95],
    Cf: [17, 8.5, 1200, 0],
    Do: [10.5, 6.5, 950, 0],
    Dc: [7, 15, 750, 0.2],
    E: [-2, 16, 500, 0.2],
    Ft: [-5, 10, 350, 0],
    Fi: [-25, 12, 150, 0],
  },
  koppen: {
    Af: [26, 1, 2600, 0],
    Am: [26, 1.5, 2600, 0.9],
    Aw: [25, 2.5, 1300, 0.95],
    BWh: [25, 7, 60, 0],
    BWk: [10, 14, 60, 0],
    BSh: [24, 7, 420, 0.3],
    BSk: [10, 13, 300, 0.2],
    Csa: [16, 8, 650, -0.95],
    Csb: [13, 5, 800, -0.95],
    Csc: [7, 4.5, 800, -0.95],
    Cwa: [19, 8, 1200, 0.98],
    Cwb: [15, 4, 1100, 0.98],
    Cwc: [7, 4.5, 900, 0.98],
    Cfa: [16, 9, 1200, 0],
    Cfb: [10.5, 6, 900, 0],
    Cfc: [6, 5, 1000, 0],
    Dsa: [9, 16, 600, -0.95],
    Dsb: [5, 14, 600, -0.95],
    Dsc: [-1, 14, 500, -0.95],
    Dsd: [-14, 30, 400, -0.95],
    Dwa: [8, 17, 700, 0.99],
    Dwb: [3, 17, 600, 0.99],
    Dwc: [-3, 17, 500, 0.99],
    Dwd: [-13, 30, 300, 0.99],
    Dfa: [8, 17, 800, 0.2],
    Dfb: [4, 15, 700, 0.2],
    Dfc: [-3, 16, 550, 0.2],
    Dfd: [-14, 30, 350, 0.2],
    ET: [-5, 10, 350, 0],
    EF: [-25, 12, 150, 0],
  },
};

/** Blends go in steps of 1/20. */
const STEPS = 20;
/** Rain goes at least 60% of the way to the textbook year. */
const LEAST_RAIN_STEPS = 12;

function total(months: Months): number {
  let sum = 0;
  for (let month = 0; month < 12; month++) sum += months[month]!;
  return sum;
}

/**
 * The textbook year of the rule's code. A two-letter code ("BS") stands for its subtypes: the one whose mean is
 * nearest the model's, else the first. So the rain can step inside such a zone; no realm draws these codes.
 */
function textbookOf({ system, code }: ZoneRule, mean?: number): Textbook {
  const table: Record<string, Textbook> = TEXTBOOK[system];
  const codes: readonly string[] = system === "trewartha" ? TREWARTHA_CODES : KOPPEN_CODES;
  let best: Textbook | undefined;
  for (const known of codes) {
    if (!known.startsWith(code)) continue;
    const year = table[known]!;
    if (!best || (mean !== undefined && Math.abs(year[0] - mean) < Math.abs(best[0] - mean))) {
      best = year;
    }
  }
  return best!;
}

/** A cosine year peaking in mid July in the north and mid January in the south. */
function cosineYear(
  [mean, swing, rain, summerShare]: Textbook,
  southern: boolean
): { temps: Float64Array; rains: Float64Array } {
  const temps = new Float64Array(12);
  const rains = new Float64Array(12);
  for (let month = 0; month < 12; month++) {
    const season = Math.cos((2 * Math.PI * (month - 6)) / 12) * (southern ? -1 : 1);
    temps[month] = mean + swing * season;
    rains[month] = (rain / 12) * (1 + summerShare * season);
  }
  return { temps, rains };
}

export const textbookYear = (
  rule: ZoneRule,
  southern: boolean
): { temps: Float64Array; rains: Float64Array } => cosineYear(textbookOf(rule), southern);

function blendInto(out: Float64Array, from: Months, to: Months, blend: number): void {
  for (let month = 0; month < 12; month++) {
    out[month] = from[month]! * (1 - blend) + to[month]! * blend;
  }
}

/**
 * The smallest blend stops at the zone's driest or wettest edge, where humid places read far too dry. So the rain takes
 * the first step from 60% up that meets the rule, or, with none, the nearest below that does: down to the smallest
 * blend, which `fitted.rains` already holds.
 */
function bendRain(
  rule: ZoneRule,
  fitted: FittedMonths,
  rains: Months,
  goal: Months,
  southern: boolean
): void {
  const smallest = Math.round(fitted.rainBlend * STEPS);
  const start = Math.max(LEAST_RAIN_STEPS, smallest);
  const further = new Float64Array(12);
  const takes = (step: number): boolean => {
    blendInto(further, rains, goal, step / STEPS);
    const met = meetsRule(rule, fitted.temps, further, southern);
    if (met) fitted.rains = further;
    return met;
  };
  for (let step = start; step <= STEPS; step++) if (takes(step)) return;
  for (let step = start - 1; step > smallest; step--) if (takes(step)) return;
}

/**
 * Finds the smallest blends toward the textbook year that meet the rule (the two in order of their sum, the smaller
 * temperature blend first; a whole blend of both is the textbook year, so one always does), then bends the rain.
 */
export function fitMonths(
  rule: ZoneRule | null,
  temps: Months,
  rains: Months,
  southern: boolean
): FittedMonths {
  const fitted = {
    temps: new Float64Array(temps),
    rains: new Float64Array(rains),
    temperatureBlend: 0,
    rainBlend: 0,
  };
  if (!rule) return fitted;
  const goal = cosineYear(textbookOf(rule, total(temps) / 12), southern);
  for (let sum = 0; sum <= 2 * STEPS; sum++) {
    for (let step = Math.max(0, sum - STEPS); step <= Math.min(sum, STEPS); step++) {
      fitted.temperatureBlend = step / STEPS;
      fitted.rainBlend = (sum - step) / STEPS;
      blendInto(fitted.temps, temps, goal.temps, fitted.temperatureBlend);
      blendInto(fitted.rains, rains, goal.rains, fitted.rainBlend);
      if (meetsRule(rule, fitted.temps, fitted.rains, southern)) {
        bendRain(rule, fitted, rains, goal.rains, southern);
        return fitted;
      }
    }
  }
  return fitted;
}

/** How far the model had to be bent to meet the rule, 0 to 2. */
export const stretchOf = (f: FittedMonths): number => f.temperatureBlend + f.rainBlend;

export type MisfitReason = "wetter" | "drier" | "warmer" | "colder" | "seasons";

/** Under this yearly rain, in mm, a year has no timing to speak of. */
const RAIN_WITH_SEASONS = 10;

/** The textbook's monthly shape at the model's own yearly rain meets the rule: only the timing is wrong. */
function rainIsOnlyMistimed(
  rule: ZoneRule,
  rains: Months,
  goal: Float64Array,
  southern: boolean,
  fittedTemps: Months
): boolean {
  const own = total(rains);
  if (own < RAIN_WITH_SEASONS) return false;
  const scale = own / total(goal);
  return meetsRule(
    rule,
    fittedTemps,
    goal.map((rain) => rain * scale),
    southern
  );
}

/** Why the drawn zone and the model disagree, judged by the smallest blends. */
export function misfitReason(
  rule: ZoneRule,
  temps: Months,
  rains: Months,
  southern: boolean,
  fitted: FittedMonths
): MisfitReason {
  const { temperatureBlend, rainBlend } = fitted;
  const own = total(rains);
  const goal = cosineYear(textbookOf(rule, total(temps) / 12), southern).rains;
  // The yearly rain at the smallest blend
  const needed = own + (total(goal) - own) * rainBlend;
  const warmer = (total(temps) - total(fitted.temps)) / 12;
  const moved = Math.abs(warmer) > 1;
  // Over 10 °C off, and bent at least as much as the rain: the temperature is the larger fault
  const farOff = temperatureBlend >= rainBlend && Math.abs(warmer) > 10;
  const rainAtFault =
    !farOff &&
    rainBlend > 0 &&
    (rainBlend >= temperatureBlend || own < needed / 2 || own > needed * 2 || !moved);
  if (rainAtFault) {
    if (rainIsOnlyMistimed(rule, rains, goal, southern, fitted.temps)) return "seasons";
    return own > needed ? "wetter" : "drier";
  }
  if (moved) return warmer > 0 ? "warmer" : "colder";
  return "seasons";
}
