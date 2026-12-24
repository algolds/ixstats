"use client";

import dynamic from "next/dynamic";
import React from "react";
import { useFactbookMetrics } from "~/components/mycountry/shared/headers/FactbookMetricsProvider";

type MetricModalComponent = React.ComponentType<{
  isOpen: boolean;
  onClose: () => void;
  countryId: string;
  countryName?: string;
}>;

// Loaded when opened: their charts are about 150 KB
const GdpDetailsModal = dynamic(
  () =>
    import("~/components/mycountry/shared/modals/metric-details/GdpDetailsModal").then(
      (m) => m.GdpDetailsModal
    ),
  { ssr: false }
);
const PopulationDetailsModal = dynamic(
  () =>
    import("~/components/mycountry/shared/modals/metric-details/PopulationDetailsModal").then(
      (m) => m.PopulationDetailsModal
    ),
  { ssr: false }
);
const LaborDetailsModal = dynamic(
  () =>
    import("~/components/mycountry/shared/modals/metric-details/LaborDetailsModal").then(
      (m) => m.LaborDetailsModal
    ),
  { ssr: false }
);
const GovernmentSpendingModal = dynamic(
  () =>
    import("~/components/mycountry/shared/modals/metric-details/GovernmentSpendingModal").then(
      (m) => m.GovernmentSpendingModal
    ),
  { ssr: false }
);
const DebtAnalysisModal = dynamic(
  () =>
    import("~/components/mycountry/shared/modals/metric-details/DebtAnalysisModal").then(
      (m) => m.DebtAnalysisModal
    ),
  { ssr: false }
);
const DemographicsHealthModal = dynamic(
  () =>
    import("~/components/mycountry/shared/modals/metric-details/DemographicsHealthModal").then(
      (m) => m.DemographicsHealthModal
    ),
  { ssr: false }
);

/** The detail modal each metric type opens. */
const METRIC_MODALS: Record<string, MetricModalComponent> = {
  gdp: GdpDetailsModal,
  "gdp-per-capita": GdpDetailsModal,
  "total-gdp": GdpDetailsModal,
  population: PopulationDetailsModal,
  "population-density": PopulationDetailsModal,
  "labor-force": LaborDetailsModal,
  employment: LaborDetailsModal,
  unemployment: LaborDetailsModal,
  "government-spending": GovernmentSpendingModal,
  debt: DebtAnalysisModal,
  "demographics-health": DemographicsHealthModal,
  "life-expectancy": DemographicsHealthModal,
};

/**
 * FactbookModals — shared metric-details modal renderer.
 *
 * Reads all modal state from `useFactbookMetrics()` context so the modals are
 * rendered once per provider tree (both the /mycountry tab system and the
 * public factbook route shell).
 */
export function FactbookModals() {
  const { country, isMetricModalOpen, metricType, modalCountryId, closeMetricModal } =
    useFactbookMetrics();
  const ActiveMetricModal = metricType ? METRIC_MODALS[metricType] : undefined;

  if (!ActiveMetricModal) return null;

  return (
    <ActiveMetricModal
      isOpen={isMetricModalOpen}
      onClose={closeMetricModal}
      countryId={modalCountryId || country?.id || ""}
      countryName={country?.name}
    />
  );
}
