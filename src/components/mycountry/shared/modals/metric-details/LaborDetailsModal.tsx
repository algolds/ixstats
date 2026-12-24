"use client";

import React from "react";
import { ESTIMATED_FIGURE_NOTE } from "~/lib/economy/country-relations";
import {
  Group as Users,
  Suitcase as Briefcase,
  StatUp as TrendingUp,
  StatDown as TrendingDown,
  StatsReport as BarChart3,
  InfoCircle as Info,
  Activity,
} from "iconoir-react";
import { useCountryEconomicData } from "~/hooks/useCountryEconomicData";
import { XAxis, YAxis, CartesianGrid, BarChart, Bar, ResponsiveContainer, Tooltip } from "recharts";
import { FacetChartTooltip } from "~/components/ui/chart";
import { FACET_AXIS_TICK } from "~/lib/design/chart-colors";
import { BaseMetricDetailsModal } from "./BaseMetricDetailsModal";
import { MetricModalLayout } from "./MetricModalLayout";
import { money, percent, recorded } from "~/lib/format/recorded";
import { formatCompactCurrency, formatCompactNumber } from "~/lib/utils/format-utils";
import type { MetricModalTab } from "./types";

interface LaborDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  countryId: string;
  countryName?: string;
}

const TABS: MetricModalTab[] = [
  { id: "overview", label: "Overview", icon: BarChart3 },
  { id: "breakdown", label: "Breakdown", icon: Info },
];

type EconomicData = ReturnType<typeof useCountryEconomicData>;
type LaborViewProps = Pick<EconomicData, "countryData"> & {
  labor: NonNullable<EconomicData["economyData"]>["labor"] | undefined;
};

function LaborOverview({ labor, countryData, estimated }: LaborViewProps & { estimated: boolean }) {
  const workforce = recorded(labor?.totalWorkforce);
  const population = recorded(countryData?.currentPopulation);
  // People at a rate of the workforce, compact ("72.4M"), or "–" when either is not recorded.
  const peopleAt = (ratePercent: number | undefined) => {
    const rate = recorded(ratePercent);
    return rate == null || workforce == null
      ? "–"
      : formatCompactNumber((rate * workforce) / 100, "–");
  };

  return (
    <MetricModalLayout variant="labor">
      <MetricModalLayout.MainArea>
        <MetricModalLayout.Panel
          icon={Briefcase}
          title="Labor force"
          subtitle="Who works, who is looking, and what they earn."
          contentClassName="flex flex-1 flex-col justify-center"
        >
          <MetricModalLayout.TileGrid>
            <MetricModalLayout.Tile
              value={
                workforce != null && population != null
                  ? percent((workforce / population) * 100)
                  : "–"
              }
              label="Share of population"
            />
            <MetricModalLayout.Tile value={peopleAt(labor?.employmentRate)} label="Employed" />
            <MetricModalLayout.Tile value={peopleAt(labor?.unemploymentRate)} label="Unemployed" />
            <MetricModalLayout.Tile
              value={money(labor?.averageAnnualIncome)}
              label="Average income"
            />
          </MetricModalLayout.TileGrid>

          <MetricModalLayout.Note icon={Info}>
            Workforce dynamics play a critical role in determining overall production efficiency and
            industrial stability. High employment rates support higher consumer demand and
            stability, while the average income influences domestic market velocity.
          </MetricModalLayout.Note>
        </MetricModalLayout.Panel>
      </MetricModalLayout.MainArea>

      <MetricModalLayout.Sidebar>
        <MetricModalLayout.StatCard
          label="Total workforce"
          value={workforce}
          decimalPlaces={0}
          icon={Users}
          variant="labor"
        />
        <MetricModalLayout.StatCard
          label="Participation rate"
          value={recorded(labor?.laborForceParticipationRate)}
          suffix="%"
          decimalPlaces={1}
          icon={Activity}
          variant="labor"
        />
        <MetricModalLayout.StatCard
          label="Employment rate"
          value={recorded(labor?.employmentRate)}
          suffix="%"
          decimalPlaces={1}
          icon={TrendingUp}
          variant="labor"
        />
        <MetricModalLayout.StatCard
          label={
            estimated
              ? `Unemployment rate (${ESTIMATED_FIGURE_NOTE.toLowerCase()})`
              : "Unemployment rate"
          }
          value={recorded(labor?.unemploymentRate)}
          suffix="%"
          decimalPlaces={1}
          icon={TrendingDown}
          variant="labor"
        />
      </MetricModalLayout.Sidebar>
    </MetricModalLayout>
  );
}

function LaborBreakdown({ labor, countryData }: LaborViewProps) {
  const sectors: Record<string, number> = labor?.employmentBySector ?? {};
  const sectorData = Object.entries(sectors)
    .slice(0, 8)
    .map(([name, value]) => ({
      name: name.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
      value: parseFloat(value.toFixed(1)),
    }))
    .sort((a, b) => b.value - a.value);

  return (
    <MetricModalLayout variant="labor">
      <MetricModalLayout.MainArea>
        <MetricModalLayout.Panel
          title="Employment by sector"
          subtitle="Workforce distribution across key industrial sectors"
        >
          {sectorData.length > 0 ? (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={sectorData}
                  layout="vertical"
                  margin={{ top: 4, right: 8, bottom: 0, left: 0 }}
                >
                  <CartesianGrid
                    horizontal={false}
                    strokeDasharray="3 3"
                    stroke="var(--color-separator)"
                  />
                  <XAxis
                    type="number"
                    axisLine={false}
                    tickLine={false}
                    tick={FACET_AXIS_TICK}
                    tickFormatter={(v: number) => `${v}%`}
                  />
                  <YAxis
                    dataKey="name"
                    type="category"
                    axisLine={false}
                    tickLine={false}
                    width={116}
                    tick={FACET_AXIS_TICK}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--color-fill-4)" }}
                    content={<FacetChartTooltip valueFormatter={(val) => `${val.toFixed(1)}%`} />}
                  />
                  <Bar
                    dataKey="value"
                    fill="var(--color-chart-1)"
                    radius={[0, 4, 4, 0]}
                    name="Share"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center py-12">
              <Briefcase className="text-label-secondary mb-2 h-8 w-8 opacity-40" />
              <p className="text-label-secondary text-body">No sector data available</p>
            </div>
          )}
        </MetricModalLayout.Panel>
      </MetricModalLayout.MainArea>

      <MetricModalLayout.Sidebar>
        <MetricModalLayout.SidePanel
          title="Productivity metrics"
          subtitle="Workforce efficiency and output"
        >
          <MetricModalLayout.Metric
            label="GDP per worker"
            value={
              countryData?.currentTotalGdp && labor?.totalWorkforce
                ? formatCompactCurrency(countryData.currentTotalGdp / labor.totalWorkforce, "–")
                : "–"
            }
          />
          <MetricModalLayout.Metric
            label="Productivity index"
            value={labor?.skillsAndProductivity?.laborProductivityIndex?.toFixed(2) ?? "–"}
          />
          <MetricModalLayout.Metric
            label="Average schooling"
            value={
              labor?.skillsAndProductivity?.averageEducationYears
                ? `${labor.skillsAndProductivity.averageEducationYears.toFixed(1)} years`
                : "–"
            }
          />
        </MetricModalLayout.SidePanel>
      </MetricModalLayout.Sidebar>
    </MetricModalLayout>
  );
}

export function LaborDetailsModal({
  isOpen,
  onClose,
  countryId,
  countryName,
}: LaborDetailsModalProps) {
  const {
    countryData,
    economyData,
    isLoading: countryLoading,
  } = useCountryEconomicData(countryId, isOpen);
  const labor = economyData?.labor;

  const tabs = {
    overview: (
      <LaborOverview
        labor={labor}
        countryData={countryData}
        estimated={economyData?.estimated?.unemploymentRate ?? false}
      />
    ),
    breakdown: <LaborBreakdown labor={labor} countryData={countryData} />,
  };
  return (
    <BaseMetricDetailsModal
      isOpen={isOpen}
      onClose={onClose}
      countryId={countryId}
      countryName={countryName}
      title="Labor force analysis"
      description="Detailed workforce and employment metrics"
      icon={Users}
      iconColor="text-label-secondary"
      tabs={TABS}
      isLoading={countryLoading}
      variant="labor"
    >
      {(tab) =>
        countryLoading ? (
          <MetricModalLayout.Loading
            variant="labor"
            mainHeight={tab === "overview" ? 300 : 350}
            sidebarCards={tab === "overview" ? 4 : 0}
          />
        ) : (
          (tabs[tab as keyof typeof tabs] ?? null)
        )
      }
    </BaseMetricDetailsModal>
  );
}
