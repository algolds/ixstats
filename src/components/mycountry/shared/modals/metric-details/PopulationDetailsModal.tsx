"use client";

import React from "react";
import {
  Group as Users,
  StatUp as TrendingUp,
  Globe,
  Activity,
  ArrowUp,
  ArrowDown,
  Minus as Equal,
  MapPin,
  StatsReport as BarChart3,
  GraphUp as LineChart,
  InfoCircle as Info,
} from "iconoir-react";
import { api } from "~/trpc/react";
import { Skeleton } from "~/components/ui/skeleton";
import { Badge } from "~/components/ui/badge";
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Bar,
  BarChart,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import { formatPopulation } from "~/lib/utils/format-utils";
import { useNationClockFor } from "~/hooks/useNationClock";
import type { RealmCalendar } from "~/lib/realms/realm-clock";
import { cn } from "~/lib/utils/cn";
import { FacetChartTooltip } from "~/components/ui/chart";
import { FACET_AXIS_TICK } from "~/lib/design/chart-colors";
import { BaseMetricDetailsModal } from "./BaseMetricDetailsModal";
import type { MetricModalTab, TimeRange, ChartType } from "./types";
import { MetricModalLayout } from "./MetricModalLayout";
import { filterAndSortHistory } from "./hooks/useMetricHistoryFilter";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "~/components/ui/hover-card";
import { Button } from "~/components/ui/button";
import { Card } from "~/components/ui/card";
import {
  POPULATION_TIERS,
  toChartPoint,
  computePerformance,
  type PopulationChartDataPoint,
  type PopulationCountryData,
  type PerformanceMetrics,
} from "~/lib/mycountry/population-details";
import { POPULATION_COLOR, PopulationTrendChart } from "./PopulationTrendChart";

interface PopulationDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  countryId: string;
  countryName?: string;
}

const TABS: MetricModalTab[] = [
  { id: "overview", label: "Overview", icon: BarChart3 },
  { id: "trends", label: "Trends", icon: LineChart },
  { id: "comparison", label: "Comparison", icon: Globe },
];

const signedTone = (value: number) =>
  value > 0 ? "text-green" : value < 0 ? "text-destructive" : "text-label-secondary";

function TierInfoPopover({ currentIndex }: { currentIndex: number }) {
  return (
    <HoverCard>
      <HoverCardTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          aria-label="About population tiers"
          className="text-label-secondary hover:text-label size-5 rounded-full"
        >
          <Info className="size-3" />
        </Button>
      </HoverCardTrigger>
      <HoverCardContent side="top" align="end" className="w-72 p-3">
        <h4 className="text-label text-headline mb-2">Population tier system</h4>
        <div className="space-y-2">
          {POPULATION_TIERS.map((tier, idx) => (
            <div
              key={tier.name}
              className={cn(
                "rounded-control-sm text-footnote flex items-center justify-between border px-2 py-1",
                idx === currentIndex ? "border-ring bg-fill-3" : "border-separator"
              )}
            >
              <span
                className={cn(
                  "text-caption font-semibold",
                  idx === currentIndex ? "text-label" : "text-label-secondary"
                )}
              >
                {tier.name}
              </span>
              <span className="text-label-secondary text-footnote">{tier.description}</span>
              {idx === currentIndex && (
                <Badge variant="default" className="ml-1">
                  Current
                </Badge>
              )}
            </div>
          ))}
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}

function PerformanceSummary({ metrics }: { metrics: PerformanceMetrics }) {
  const GrowthIcon = metrics.growth > 0 ? ArrowUp : metrics.growth < 0 ? ArrowDown : Equal;
  const tileClass = "flex flex-col justify-center p-4 text-center";
  return (
    <MetricModalLayout.Panel
      icon={BarChart3}
      title="Population performance"
      subtitle="Growth over the last five years, and how the population compares."
      contentClassName="flex flex-1 flex-col justify-center"
    >
      <MetricModalLayout.TileGrid columns="grid-cols-1 md:grid-cols-3">
        <Card variant="well" padding="none" className={tileClass}>
          <div className="text-caption text-label-secondary mb-1 flex items-center justify-center gap-2">
            <GrowthIcon className={cn("h-4 w-4", signedTone(metrics.growth))} />
            Annual growth
          </div>
          <span className={cn("text-title-2", signedTone(metrics.growth))}>
            {metrics.growth > 0 ? "+" : ""}
            {metrics.growth.toFixed(2)}%
          </span>
        </Card>

        <Card variant="well" padding="none" className={tileClass}>
          <span className="text-caption text-label-secondary mb-1 block">vs global average</span>
          <span className={cn("text-title-2", signedTone(metrics.globalComparison))}>
            {metrics.globalComparison > 0 ? "+" : ""}
            {metrics.globalComparison.toFixed(1)}%
          </span>
          <span className="text-label-secondary text-footnote mt-0.5">
            Average {formatPopulation(metrics.globalAverage)}
          </span>
        </Card>

        <Card variant="well" padding="none" className={tileClass}>
          <span className="text-caption text-label-secondary mb-1 block">World ranking</span>
          <span className="text-label text-title-2">
            {metrics.rank == null ? "–" : `#${metrics.rank}`}
          </span>
          <span className="text-label-secondary text-footnote mt-0.5">
            of {metrics.totalCountries} countries
          </span>
        </Card>
      </MetricModalLayout.TileGrid>
    </MetricModalLayout.Panel>
  );
}

type ComparisonRow = {
  name: string;
  fullName: string;
  population: number;
  isCurrentCountry: boolean;
};

function PopulationOverview({
  country,
  metrics,
  hasGlobalStats,
}: {
  country: PopulationCountryData;
  metrics: PerformanceMetrics;
  hasGlobalStats: boolean;
}) {
  const tierIndex = POPULATION_TIERS.findIndex(
    (tier) => country.currentPopulation >= tier.min && country.currentPopulation <= tier.max
  );

  return (
    <MetricModalLayout variant="social">
      <MetricModalLayout.MainArea>
        {hasGlobalStats && <PerformanceSummary metrics={metrics} />}
      </MetricModalLayout.MainArea>

      <MetricModalLayout.Sidebar>
        <MetricModalLayout.StatCard
          label="Current population"
          value={country.currentPopulation}
          decimalPlaces={0}
          icon={Users}
          variant="social"
        />
        <MetricModalLayout.StatCard
          label="Growth rate"
          value={country.populationGrowthRate * 100}
          suffix="%"
          decimalPlaces={2}
          icon={TrendingUp}
          variant="social"
        />
        <MetricModalLayout.StatCard
          label="Population density"
          value={Math.round(metrics.density) || 0}
          suffix="/km²"
          icon={MapPin}
          variant="social"
        />
        <MetricModalLayout.Classification
          bordered={false}
          label={
            <div className="flex items-center justify-between">
              <span className="text-footnote text-label-secondary font-medium">
                Population tier
              </span>
              <TierInfoPopover currentIndex={tierIndex} />
            </div>
          }
          description="Influences national worker recruitment capacity, taxable demographic brackets, and structural demands."
        >
          <Badge variant="default" className="text-headline">
            {POPULATION_TIERS[tierIndex]?.name || "Unknown"}
          </Badge>
        </MetricModalLayout.Classification>
      </MetricModalLayout.Sidebar>
    </MetricModalLayout>
  );
}

function PopulationTrends({
  chartData,
  chartType,
  country,
  trailing,
  calendar,
}: {
  chartData: PopulationChartDataPoint[];
  chartType: ChartType;
  country: PopulationCountryData | null | undefined;
  trailing: number | undefined;
  calendar: RealmCalendar;
}) {
  if (chartData.length === 0) {
    return <MetricModalLayout.Empty icon={Activity} message="No historical data available" />;
  }

  return (
    <MetricModalLayout variant="social">
      <MetricModalLayout.MainArea>
        <MetricModalLayout.Panel
          contentClassName=""
          icon={Activity}
          title="Population trends"
          subtitle={`${chartData.length} recorded ${chartData.length === 1 ? "point" : "points"}${
            country
              ? `, growing ${(country.populationGrowthRate * 100).toFixed(2)}% a year now`
              : ""
          }`}
        >
          <div className="h-[350px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PopulationTrendChart data={chartData} chartType={chartType} calendar={calendar} />
            </ResponsiveContainer>
          </div>
        </MetricModalLayout.Panel>
      </MetricModalLayout.MainArea>

      <MetricModalLayout.Sidebar>
        <MetricModalLayout.Highlights>
          <MetricModalLayout.Highlight
            label="Peak population"
            value={formatPopulation(Math.max(...chartData.map((d) => d.population)))}
          />
          <MetricModalLayout.Highlight
            label="Annual growth"
            tone={trailing == null ? undefined : signedTone(trailing)}
            value={trailing == null ? "–" : `${trailing > 0 ? "+" : ""}${trailing.toFixed(2)}%`}
          />
        </MetricModalLayout.Highlights>
      </MetricModalLayout.Sidebar>
    </MetricModalLayout>
  );
}

function PopulationComparison({
  comparison,
  isLoading,
  breakdown,
}: {
  comparison: ComparisonRow[];
  isLoading: boolean;
  breakdown: Array<{ name: string; value: number; color: string; percentage: number }>;
}) {
  return (
    <MetricModalLayout variant="social">
      <MetricModalLayout.MainArea>
        <MetricModalLayout.Panel
          className="flex flex-1 flex-col"
          contentClassName="flex flex-1 flex-col justify-center"
          icon={Globe}
          title="Global population rankings"
        >
          {isLoading ? (
            <Skeleton className="h-64 w-full" />
          ) : comparison.length > 0 ? (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={comparison.slice(0, 10)}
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
                    tickFormatter={(value) => formatPopulation(value)}
                    axisLine={false}
                    tickLine={false}
                    tick={FACET_AXIS_TICK}
                  />
                  <YAxis
                    dataKey="name"
                    type="category"
                    width={88}
                    axisLine={false}
                    tickLine={false}
                    tick={FACET_AXIS_TICK}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--color-fill-4)" }}
                    content={
                      <FacetChartTooltip
                        labelFormatter={(label, payload) => {
                          const fullName = payload?.[0]?.payload?.fullName;
                          return typeof fullName === "string" ? fullName : String(label);
                        }}
                        valueFormatter={(val) => formatPopulation(val)}
                      />
                    }
                  />
                  <Bar dataKey="population" name="Population" radius={[0, 4, 4, 0]}>
                    {comparison.slice(0, 10).map((row) => (
                      <Cell
                        key={row.fullName}
                        fill={row.isCurrentCountry ? POPULATION_COLOR : "var(--color-fill-2)"}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="text-label-secondary flex h-64 items-center justify-center">
              No comparison data available
            </div>
          )}
        </MetricModalLayout.Panel>
      </MetricModalLayout.MainArea>

      <MetricModalLayout.Sidebar>
        <MetricModalLayout.SidePanel title="Demographics breakdown" contentClassName="space-y-3">
          {breakdown.length === 0 ? (
            <p className="text-label-secondary text-footnote py-8 text-center">
              No urban/rural split recorded
            </p>
          ) : (
            <>
              <div className="flex h-40 w-full items-center justify-center">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={breakdown}
                      cx="50%"
                      cy="50%"
                      innerRadius={44}
                      outerRadius={62}
                      paddingAngle={2}
                      stroke="none"
                      dataKey="value"
                      nameKey="name"
                    >
                      {breakdown.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      content={
                        <FacetChartTooltip
                          hideLabel
                          valueFormatter={(val) => formatPopulation(val)}
                        />
                      }
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              <ul className="divide-separator/60 max-h-[160px] divide-y overflow-y-auto pr-1">
                {breakdown.map((segment) => (
                  <li
                    key={segment.name}
                    className="text-footnote flex items-center justify-between py-2 first:pt-0 last:pb-0"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: segment.color }}
                      />
                      <span className="text-label">{segment.name}</span>
                    </span>
                    <div className="text-right tabular-nums">
                      <div className="text-label font-semibold">
                        {formatPopulation(segment.value)}
                      </div>
                      <div className="text-label-secondary text-footnote">
                        {segment.percentage.toFixed(1)}%
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </MetricModalLayout.SidePanel>
      </MetricModalLayout.Sidebar>
    </MetricModalLayout>
  );
}

const QUERY_OPTIONS = { staleTime: 5 * 60 * 1000 };

export function PopulationDetailsModal({
  isOpen,
  onClose,
  countryId,
  countryName,
}: PopulationDetailsModalProps) {
  const options = { ...QUERY_OPTIONS, enabled: isOpen };
  const {
    data: economicData,
    isLoading: isEconomicLoading,
    refetch,
  } = api.countries.getByIdWithEconomicData.useQuery({ id: countryId }, options);
  const { data: historicalData, isLoading: isHistoricalLoading } =
    api.historical.getCountryHistory.useQuery({ countryId }, options);
  // Compared within the country's own realm (the map can show another realm's nation), once it is known.
  const realm = { realm: economicData?.realm?.slug ?? undefined };
  const realmOptions = { ...options, enabled: isOpen && !!economicData };
  const { data: globalStats, isLoading: isGlobalLoading } = api.countries.getGlobalStats.useQuery(
    realm,
    realmOptions
  );
  // The whole ranked list (up to the procedure's cap) so the rank is real; the chart shows the top ten.
  const { data: topCountries, isLoading: isTopCountriesLoading } =
    api.countries.getTopCountriesByPopulation.useQuery({ limit: 100, ...realm }, realmOptions);

  const country: PopulationCountryData | null | undefined = economicData;
  // The chart's windows and years run on the country's realm clock and calendar (it may be another realm's,
  // e.g. from the map), never the page's until the country is known.
  const realmClock = useNationClockFor(economicData ?? null);
  const clock = economicData ? realmClock : null;
  const isLoading = isEconomicLoading || isHistoricalLoading || isGlobalLoading;

  const chartDataFor = (timeRange: TimeRange) =>
    clock
      ? filterAndSortHistory(
          historicalData,
          timeRange,
          (point, _, rawTimestamp) => toChartPoint(point, rawTimestamp, clock.calendar),
          100,
          clock
        )
      : [];

  const comparison: ComparisonRow[] = country
    ? (topCountries ?? [])
        .map((c) => ({
          name: c.name.length > 12 ? `${c.name.substring(0, 11)}…` : c.name,
          fullName: c.name,
          population: c.currentPopulation,
          isCurrentCountry: c.id === countryId,
        }))
        .sort((a, b) => b.population - a.population)
    : [];

  // Only the recorded urban/rural split; no estimate is derived when it is missing.
  const urban = country?.urbanPopulationPercent;
  const rural = country?.ruralPopulationPercent;
  const breakdown =
    country && urban != null && rural != null
      ? [
          {
            name: "Urban population",
            value: (country.currentPopulation * urban) / 100,
            color: "var(--color-chart-1)",
            percentage: urban,
          },
          {
            name: "Rural population",
            value: (country.currentPopulation * rural) / 100,
            color: "var(--color-chart-3)",
            percentage: rural,
          },
        ]
      : [];

  // Trailing growth uses the 5y window, matching the Trends tab's default range.
  const metrics = country
    ? computePerformance(
        country,
        chartDataFor("5y"),
        globalStats,
        comparison.findIndex((c) => c.isCurrentCountry),
        comparison.length
      )
    : null;

  const renderTab = (tab: string, timeRange: TimeRange, chartType: ChartType) => {
    if (tab === "overview") {
      if (isEconomicLoading) {
        return <MetricModalLayout.Loading variant="social" mainHeight={300} sidebarCards={3} />;
      }
      return country && metrics ? (
        <PopulationOverview country={country} metrics={metrics} hasGlobalStats={!!globalStats} />
      ) : null;
    }
    if (tab === "trends") {
      return isHistoricalLoading || !clock ? (
        <MetricModalLayout.Loading variant="social" mainHeight={400} sidebarCards={0} />
      ) : (
        <PopulationTrends
          calendar={clock.calendar}
          chartData={chartDataFor(timeRange)}
          chartType={chartType}
          country={country}
          trailing={metrics?.growth}
        />
      );
    }
    if (tab === "comparison") {
      return (
        <PopulationComparison
          comparison={comparison}
          isLoading={isTopCountriesLoading}
          breakdown={breakdown}
        />
      );
    }
    return null;
  };

  return (
    <BaseMetricDetailsModal
      isOpen={isOpen}
      onClose={onClose}
      countryId={countryId}
      countryName={countryName}
      title="Population analysis"
      description="Demographics, growth trends and comparisons"
      icon={Users}
      iconColor="text-label-secondary"
      tabs={TABS}
      isLoading={isLoading}
      onRefresh={() => refetch()}
      variant="social"
      persistKey="ixstats:pop-analysis"
      defaultTimeRange="5y"
    >
      {renderTab}
    </BaseMetricDetailsModal>
  );
}
