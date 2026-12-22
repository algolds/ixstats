/**
 * overlay-metrics.ts — Derive map-overlay metric values from existing DB columns.
 *
 * The `country` table stores `overallNationalHealth` and `tradeBalance` columns,
 * but they default to 0 and are largely unpopulated. These helpers compute
 * meaningful, non-uniform values at query time from related data so the
 * Health and Trade Balance choropleth overlays render variation without a
 * schema migration or background write loop.
 */

import { clamp } from "~/lib/utils";

/** Fields read from `country` to build a deterministic health score. */
export interface HealthInput {
  lifeExpectancy?: number | null;
  literacyRate?: number | null;
  povertyRate?: number | null;
  urbanPopulationPercent?: number | null;
  populationWellbeing?: number | null;
  economicVitality?: number | null;
  currentGdpPerCapita?: number | null;
}

/**
 * Derive a national health index (0–100) from the demographic and economic
 * fields that are normally populated for countries.
 *
 * When dedicated health metrics (life expectancy, literacy, poverty) are
 * available, they dominate the score. Otherwise the score falls back to a
 * blend of GDP per capita, economic vitality, and population wellbeing so
 * the choropleth still shows variation on a fresh or sparse database.
 */
export function deriveNationalHealthScore(input: HealthInput): number {
  const lifeExpectancyScore = clamp(((input.lifeExpectancy ?? 0) / 85) * 100, 0, 100);
  const wellbeingScore = clamp(input.populationWellbeing ?? 0, 0, 100);
  const literacyScore = clamp(input.literacyRate ?? 0, 0, 100);
  const povertyScore = clamp(100 - (input.povertyRate ?? 0), 0, 100);
  const gdpPerCapita = Math.max(input.currentGdpPerCapita ?? 0, 1);
  const gdpScore = clamp((Math.log(gdpPerCapita) / Math.log(100_000)) * 100, 0, 100);
  const vitalityScore = clamp(input.economicVitality ?? 0, 0, 100);

  const hasHealthMetrics =
    (input.lifeExpectancy ?? 0) > 0 ||
    (input.literacyRate ?? 0) > 0 ||
    (input.povertyRate ?? 0) > 0;

  if (hasHealthMetrics) {
    return clamp(
      lifeExpectancyScore * 0.25 +
        wellbeingScore * 0.2 +
        literacyScore * 0.2 +
        povertyScore * 0.2 +
        gdpScore * 0.1 +
        vitalityScore * 0.05,
      0,
      100
    );
  }

  // Sparse-health fallback: still deterministic and varies with GDP/wellbeing.
  return clamp(gdpScore * 0.45 + vitalityScore * 0.3 + wellbeingScore * 0.25, 0, 100);
}
