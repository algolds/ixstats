/** A place's climate through the year, as the map's "What's here" panel words it. Pure. */

/** Rounded by the server: whole °C, and rain to 10 mm. January first. */
export interface ClimateReading {
  temps: number[];
  rains: number[];
  meanTemperature: number;
  annualRain: number;
}

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** Under this many °C between the coldest and warmest month, the year is one temperature. */
const SEASONLESS_RANGE = 3;
/** Wettest and driest months this close (mm) are an even year. */
const EVEN_RANGE = 10;
/** Under this much rain a year (mm) no season is named: a few rounded months of 0 and 10 are no season. */
const DRY_YEAR = 120;

export function temperatureSentence({ temps, meanTemperature }: ClimateReading): string {
  const coldest = Math.min(...temps);
  const warmest = Math.max(...temps);
  if (warmest - coldest < SEASONLESS_RANGE) return `about ${meanTemperature} °C all year`;
  const month = (value: number) => MONTH_NAMES[temps.indexOf(value)];
  return `about ${meanTemperature} °C, from ${coldest} °C in ${month(coldest)} to ${warmest} °C in ${month(warmest)}`;
}

/** A year's rain (mm, rounded to 10) as the map and the country card word it. */
export const rainAmount = (annualRain: number): string =>
  annualRain < 10 ? "under 10 mm" : `about ${annualRain.toLocaleString("en-US")} mm`;

export function rainSentence({ rains, annualRain }: ClimateReading): string {
  const year = `${rainAmount(annualRain)} a year`;
  if (annualRain < DRY_YEAR) return year;
  const wettest = Math.max(...rains);
  if (wettest - Math.min(...rains) <= EVEN_RANGE) return `${year}, spread evenly`;
  return `${year}, wettest in ${MONTH_NAMES[rains.indexOf(wettest)]}`;
}
