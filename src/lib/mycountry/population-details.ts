/**
 * The population details modal's pure parts: chart points on the nation's realm clock, the
 * population tiers, and the performance summary (growth, global comparison, rank, density).
 */
import { realmYear } from "~/lib/realms/nation-time";
import { formatRealmDate, type RealmCalendar } from "~/lib/realms/realm-clock";

export interface PopulationChartDataPoint {
  year: number;
  population: number;
  populationGrowthRate: number;
  populationDensity: number | null;
  totalGdp: number;
  timestamp: number;
  date: string;
}

/**
 * Fields this modal reads from `countries.getByIdWithEconomicData`, whose router
 * output is currently untyped (the procedure casts its return value).
 */
export interface PopulationCountryData {
  currentPopulation: number;
  populationGrowthRate: number;
  populationDensity?: number | null;
  landArea?: number | null;
  economicTier: string;
  urbanPopulationPercent?: number | null;
  ruralPopulationPercent?: number | null;
}

export const POPULATION_TIERS = [
  { name: "Tier 1", min: 0, max: 9_999_999, description: "Under 10M" },
  { name: "Tier 2", min: 10_000_000, max: 29_999_999, description: "10M–30M" },
  { name: "Tier 3", min: 30_000_000, max: 49_999_999, description: "30M–50M" },
  { name: "Tier 4", min: 50_000_000, max: 79_999_999, description: "50M–80M" },
  { name: "Tier 5", min: 80_000_000, max: 119_999_999, description: "80M–120M" },
  { name: "Tier 6", min: 120_000_000, max: 349_999_999, description: "120M–350M" },
  { name: "Tier 7", min: 350_000_000, max: 499_999_999, description: "350M–500M" },
  { name: "Tier X", min: 500_000_000, max: Infinity, description: "500M+" },
];

/** A point on the country's realm clock, dated and yeared in its calendar. */
export function toChartPoint(
  point: {
    population?: number;
    populationGrowthRate?: number;
    populationDensity?: number | null;
    totalGdp?: number;
  },
  rawTimestamp: string | number | Date,
  calendar: RealmCalendar
): PopulationChartDataPoint {
  const timestamp =
    typeof rawTimestamp === "number" ? rawTimestamp : new Date(rawTimestamp).getTime();
  return {
    year: realmYear(timestamp, calendar),
    population: Number(point?.population ?? 0),
    populationGrowthRate: Number(point?.populationGrowthRate ?? 0) * 100,
    populationDensity: point.populationDensity ?? null,
    totalGdp: point.totalGdp ?? 0,
    timestamp,
    date: formatRealmDate(timestamp, calendar),
  };
}

export interface PerformanceMetrics {
  /** Annual growth in percent: annualised over the window, else the live rate. */
  growth: number;
  globalComparison: number;
  globalAverage: number;
  /** Rank by population among the realm's nations; null when it is not in the ranked list. */
  rank: number | null;
  totalCountries: number;
  density: number;
}

export interface GlobalStats {
  count: number;
  totalPopulation: number;
}

const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;

/**
 * Annual growth across the window's first and last points, in percent; the live rate when the window spans under a
 * quarter (points can be minutes apart, and annualising those would read noise as growth).
 */
export function windowGrowth(
  chartData: PopulationChartDataPoint[],
  liveGrowthRate: number
): number {
  const first = chartData[0];
  const last = chartData.at(-1);
  if (!first || !last || first.population <= 0) return liveGrowthRate;
  const years = (last.timestamp - first.timestamp) / YEAR_MS;
  if (years < 0.25) return liveGrowthRate;
  return (Math.pow(last.population / first.population, 1 / years) - 1) * 100;
}

export function computePerformance(
  country: PopulationCountryData,
  chartData: PopulationChartDataPoint[],
  globalStats: GlobalStats | undefined,
  rankIndex: number,
  totalCountries: number
): PerformanceMetrics {
  const population = country.currentPopulation;
  const globalAverage =
    globalStats && globalStats.count > 0 ? globalStats.totalPopulation / globalStats.count : 0;

  return {
    growth: windowGrowth(chartData, country.populationGrowthRate * 100),
    globalComparison: globalAverage > 0 ? ((population - globalAverage) / globalAverage) * 100 : 0,
    globalAverage,
    rank: rankIndex === -1 ? null : rankIndex + 1,
    totalCountries: globalStats?.count || totalCountries || 1,
    density: country.populationDensity || population / (country.landArea || 1),
  };
}
