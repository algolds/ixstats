/**
 * The published Trewartha and Köppen rules on twelve months of temperature (°C) and rain (mm), and which rule a
 * zone drawn on a realm's map stands for. Pure.
 */

import type { GeoJsonProperties } from "geojson";
import { climateCodeOf, climateZoneOf } from "~/lib/maps/climate-zones";
import { trewarthaCodeOf } from "~/lib/maps/geo-climate-codes";
import type { ClimateKey } from "~/lib/maps/realm-map-settings";

export type ClimateSystem = "trewartha" | "koppen";
export interface ZoneRule {
  system: ClimateSystem;
  code: string;
}
/** Twelve values, January first. */
export type Months = ArrayLike<number>;

export const TREWARTHA_CODES = [
  "Ar",
  "Aw",
  "Bw",
  "Bs",
  "Cs",
  "Cf",
  "Do",
  "Dc",
  "E",
  "Ft",
  "Fi",
] as const;
/** The codes only Trewartha has: a climate key using any of them is a Trewartha key. */
const TREWARTHA_ONLY = ["Ar", "Bw", "Bs", "Do", "Dc", "Ft", "Fi"];
export const KOPPEN_CODES = [
  "Af",
  "Am",
  "Aw",
  "BWh",
  "BWk",
  "BSh",
  "BSk",
  "Csa",
  "Csb",
  "Csc",
  "Cwa",
  "Cwb",
  "Cwc",
  "Cfa",
  "Cfb",
  "Cfc",
  "Dsa",
  "Dsb",
  "Dsc",
  "Dsd",
  "Dwa",
  "Dwb",
  "Dwc",
  "Dwd",
  "Dfa",
  "Dfb",
  "Dfc",
  "Dfd",
  "ET",
  "EF",
] as const;

/**
 * What the rules read off a year. One record, refilled on every read: fitting reads hundreds of candidate
 * years a pixel, over tens of thousands of pixels.
 */
const stats = {
  mean: 0,
  warmest: 0,
  coldest: 0,
  warmMonths: 0,
  annual: 0,
  summerShare: 0,
  winterShare: 0,
  driest: 0,
  dryMonths: 0,
  summerDriest: 0,
  summerWettest: 0,
  winterDriest: 0,
  winterWettest: 0,
};

/** Summer is April to September in the north, October to March in the south. */
function yearStats(temps: Months, rains: Months, southern: boolean): typeof stats {
  let heat = 0;
  let summer = 0;
  let winter = 0;
  stats.warmest = stats.summerWettest = stats.winterWettest = -Infinity;
  stats.coldest = stats.driest = stats.summerDriest = stats.winterDriest = Infinity;
  stats.warmMonths = stats.dryMonths = stats.annual = 0;
  for (let month = 0; month < 12; month++) {
    const temp = temps[month]!;
    const rain = rains[month]!;
    heat += temp;
    stats.warmest = Math.max(stats.warmest, temp);
    stats.coldest = Math.min(stats.coldest, temp);
    if (temp >= 10) stats.warmMonths++;
    stats.annual += rain;
    stats.driest = Math.min(stats.driest, rain);
    if (rain < 60) stats.dryMonths++;
    const northSummer = month >= 3 && month <= 8;
    if (northSummer === southern) {
      winter += rain;
      stats.winterDriest = Math.min(stats.winterDriest, rain);
      stats.winterWettest = Math.max(stats.winterWettest, rain);
    } else {
      summer += rain;
      stats.summerDriest = Math.min(stats.summerDriest, rain);
      stats.summerWettest = Math.max(stats.summerWettest, rain);
    }
  }
  stats.mean = heat / 12;
  stats.summerShare = stats.annual > 0 ? summer / stats.annual : 0;
  stats.winterShare = stats.annual > 0 ? winter / stats.annual : 0;
  return stats;
}
type YearStats = typeof stats;

function trewartha(y: YearStats): string {
  if (y.warmest <= 0) return "Fi";
  if (y.warmest < 10) return "Ft";
  if (y.warmMonths < 4) return "E";
  const dryBelow = 10 * Math.max(0, 2.3 * y.mean - 0.64 * y.winterShare * 100 + 41);
  if (y.annual < dryBelow) return y.annual < dryBelow / 2 ? "Bw" : "Bs";
  if (y.coldest >= 18) return y.dryMonths <= 2 ? "Ar" : "Aw";
  if (y.warmMonths < 8) return y.coldest > 0 ? "Do" : "Dc";
  const drySummer = y.summerDriest < 30 && y.summerDriest < y.winterWettest / 3 && y.annual < 890;
  return drySummer ? "Cs" : "Cf";
}

function koppen(y: YearStats): string {
  if (y.warmest <= 0) return "EF";
  if (y.warmest < 10) return "ET";
  // A rainless year has no rainy season, so it takes the middle offset
  const offset = y.annual === 0 ? 140 : y.summerShare >= 0.7 ? 280 : y.summerShare <= 0.3 ? 0 : 140;
  const dryBelow = 20 * Math.max(0, y.mean) + offset;
  if (y.annual < dryBelow) {
    return `${y.annual < dryBelow / 2 ? "BW" : "BS"}${y.mean >= 18 ? "h" : "k"}`;
  }
  if (y.coldest < 18) return temperateKoppen(y);
  if (y.driest >= 60) return "Af";
  return y.annual >= 25 * (100 - y.driest) ? "Am" : "Aw";
}

/** The three letters of a C or D climate. */
function temperateKoppen(y: YearStats): string {
  const group = y.coldest > -3 ? "C" : "D";
  return `${group}${rainLetter(y)}${heatLetter(y, group)}`;
}

function rainLetter(y: YearStats): string {
  const drySummer =
    y.summerDriest < 40 && y.summerDriest < y.winterDriest && y.summerDriest < y.winterWettest / 3;
  if (drySummer) return "s";
  const dryWinter = y.winterDriest < y.summerDriest && y.winterDriest < y.summerWettest / 10;
  return dryWinter ? "w" : "f";
}

function heatLetter(y: YearStats, group: "C" | "D"): string {
  if (y.warmest >= 22) return "a";
  if (y.warmMonths >= 4) return "b";
  return group === "D" && y.coldest < -38 ? "d" : "c";
}

export function classifyMonths(
  system: ClimateSystem,
  temps: Months,
  rains: Months,
  southern: boolean
): string {
  const year = yearStats(temps, rains, southern);
  return system === "trewartha" ? trewartha(year) : koppen(year);
}

/** The classified code equals the rule's, or starts with it ("BW" is met by "BWh"). */
export function meetsRule(
  rule: ZoneRule,
  temps: Months,
  rains: Months,
  southern: boolean
): boolean {
  return classifyMonths(rule.system, temps, rains, southern).startsWith(rule.code);
}

/** The zone code a climate feature is drawn as, before knowing whether there is a rule for it. */
function drawnCode(key: ClimateKey | undefined, properties: GeoJsonProperties): string | null {
  if (key) {
    const code = climateZoneOf(key, properties)?.code ?? null;
    return code === "Aw/As" || code === "As" ? "Aw" : code;
  }
  const generated = typeof properties?.code === "string" ? trewarthaCodeOf(properties.code) : null;
  return generated ?? climateCodeOf(undefined, properties);
}

/** H (highland) has no rule of its own; a two-letter Köppen code stands for its subtypes. */
const hasRule = (system: ClimateSystem, code: string): boolean =>
  system === "trewartha"
    ? (TREWARTHA_CODES as readonly string[]).includes(code)
    : code.length >= 2 && KOPPEN_CODES.some((known) => known.startsWith(code));

/** null for H, for a code neither system knows, and for no code. */
export function zoneRuleOf(
  key: ClimateKey | undefined,
  properties: GeoJsonProperties
): ZoneRule | null {
  const trewarthaKey = !key || key.zones.some((zone) => TREWARTHA_ONLY.includes(zone.code));
  const system: ClimateSystem = trewarthaKey ? "trewartha" : "koppen";
  const code = drawnCode(key, properties);
  return code && hasRule(system, code) ? { system, code } : null;
}
