/**
 * The GDP details modal's pure parts: chart points on the nation's realm clock and the window statistics, read
 * from the recorded GDP itself (the stored rates are GDP per capita growth, not GDP's).
 */
import { formatRealmMonth } from "~/lib/realms/nation-time";
import type { RealmCalendar } from "~/lib/realms/realm-clock";

const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;

export interface GdpPoint {
  date: string;
  timestamp: number;
  totalGdp: number;
  gdpPerCapita: number | undefined;
  gdpGrowth: number;
}

export function toGdpPoint(
  point: { totalGdp?: number; gdpPerCapita?: number; gdpGrowthRate?: number },
  rawTimestamp: string | number | Date,
  calendar: RealmCalendar
): GdpPoint {
  const timestamp =
    typeof rawTimestamp === "number" ? rawTimestamp : new Date(rawTimestamp).getTime();
  const rate = point.gdpGrowthRate ?? 0;
  return {
    date: formatRealmMonth(timestamp, calendar),
    timestamp,
    totalGdp: (point.totalGdp || 0) / 1e12,
    gdpPerCapita: point.gdpPerCapita,
    // Stored as a decimal (stat-progression writes the engine's rate); legacy rows above 0.5 were already percent.
    gdpGrowth: Math.abs(rate) <= 0.5 ? rate * 100 : rate,
  };
}

/** The largest fall from a running peak, in percent of that peak (0 when GDP never fell). */
function largestDecline(values: number[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const v of values) {
    peak = Math.max(peak, v);
    if (peak > 0) worst = Math.max(worst, ((peak - v) / peak) * 100);
  }
  return worst;
}

/** Window statistics from the recorded GDP itself (not the stored rates, which are per capita). */
export function computeGdpStats(points: GdpPoint[]) {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return null;

  const yearsElapsed = (last.timestamp - first.timestamp) / YEAR_MS;
  const ratio = first.totalGdp > 0 ? last.totalGdp / first.totalGdp : null;
  const values = points.map((p) => p.totalGdp);
  const growthValues = points.map((p) => p.gdpGrowth);
  const meanGrowth = growthValues.reduce((a, b) => a + b, 0) / growthValues.length;
  const volatility =
    growthValues.length > 1
      ? Math.sqrt(
          growthValues.reduce((acc, val) => acc + Math.pow(val - meanGrowth, 2), 0) /
            (growthValues.length - 1)
        )
      : null;

  return {
    totalGrowth: ratio === null || points.length < 2 ? null : (ratio - 1) * 100,
    // Annualised only over a quarter or more: a shorter span would blow a small change up.
    avgGrowth:
      ratio === null || yearsElapsed < 0.25 ? null : (Math.pow(ratio, 1 / yearsElapsed) - 1) * 100,
    maxGdp: Math.max(...values),
    minGdp: Math.min(...values),
    largestDecline: largestDecline(values),
    volatility,
    dataPoints: points.length,
  };
}

export type GdpStats = NonNullable<ReturnType<typeof computeGdpStats>>;
