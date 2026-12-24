"use client";

import React from "react";
import { formatCompactCurrency } from "~/lib/utils/format-utils";
import {
  Dollar as DollarSign,
  Calculator,
  StatsReport as BarChart3,
  GraphUp as LineChart,
  Globe,
  InfoCircle as Info,
} from "iconoir-react";
import { api, type RouterOutputs } from "~/trpc/react";
import { Badge } from "~/components/ui/badge";
import { Card } from "~/components/ui/card";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "~/components/ui/chart";
import { FACET_AXIS_TICK } from "~/lib/design/chart-colors";
import { XAxis, YAxis, CartesianGrid, Area, Bar, Line, ComposedChart } from "recharts";
import { useNationClockFor } from "~/hooks/useNationClock";
import {
  computeGdpStats,
  toGdpPoint,
  type GdpPoint,
  type GdpStats,
} from "~/lib/mycountry/gdp-details";
import { sentenceCase } from "~/lib/format/sentence-case";
import { BaseMetricDetailsModal } from "./BaseMetricDetailsModal";
import type { MetricModalTab, TimeRange, ChartType } from "./types";
import { MetricModalLayout } from "./MetricModalLayout";
import { filterAndSortHistory } from "./hooks/useMetricHistoryFilter";

interface GdpDetailsModalProps {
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

const GDP_TIERS = [
  { name: "Impoverished", min: 0, max: 9999, color: "text-destructive" },
  { name: "Developing", min: 10000, max: 24999, color: "text-yellow" },
  { name: "Developed", min: 25000, max: 34999, color: "text-yellow" },
  { name: "Healthy", min: 35000, max: 44999, color: "text-green" },
  { name: "Strong", min: 45000, max: 54999, color: "text-label" },
  { name: "Very Strong", min: 55000, max: 64999, color: "text-label" },
  { name: "Extravagant", min: 65000, max: Infinity, color: "text-label" },
];

const CHART_CONFIG = {
  totalGdp: { label: "Total GDP (trillions)", color: "var(--color-chart-1)" },
  gdpPerCapita: { label: "GDP per capita", color: "var(--color-chart-2)" },
  gdpGrowth: { label: "GDP growth %", color: "var(--color-chart-3)" },
};

const GDP_SERIES_COLOR = "var(--color-chart-1)";
const GROWTH_SERIES_COLOR = "var(--color-chart-3)";

type CountryData = NonNullable<RouterOutputs["countries"]["getByIdWithEconomicData"]>;
type GlobalStats = NonNullable<RouterOutputs["countries"]["getGlobalStats"]>;

/** A percentage with the given precision, or "–" when it is missing (a real 0% still reads 0%). */
const percentOrNA = (value: number | null | undefined, digits: number) =>
  value == null || !Number.isFinite(value) ? "–" : `${value.toFixed(digits)}%`;

/** A signed percentage: "+48.0%", "-3.2%". */
const signedPercent = (value: number, digits = 1) =>
  `${value > 0 ? "+" : ""}${value.toFixed(digits)}%`;

function findTier(gdpPerCapita: number) {
  const index = GDP_TIERS.findIndex((tier) => gdpPerCapita >= tier.min && gdpPerCapita <= tier.max);
  return { index, current: GDP_TIERS[index], next: GDP_TIERS[index + 1] };
}

/** The trend chart in the chosen format; "composed" overlays growth-rate bars on a second axis. */
function GdpTrendChart({ data, chartType }: { data: GdpPoint[]; chartType: ChartType }) {
  const isComposed = chartType === "composed";
  const series = {
    line: (
      <Line
        type="monotone"
        dataKey="totalGdp"
        stroke={GDP_SERIES_COLOR}
        strokeWidth={2.5}
        dot={false}
        activeDot={{ r: 4, fill: GDP_SERIES_COLOR, strokeWidth: 0 }}
        name="Total GDP (T)"
      />
    ),
    area: (
      <Area
        type="monotone"
        dataKey="totalGdp"
        stroke={GDP_SERIES_COLOR}
        strokeWidth={2.5}
        fillOpacity={1}
        fill="url(#gdpColor)"
        name="Total GDP (T)"
      />
    ),
    bar: (
      <Bar dataKey="totalGdp" fill={GDP_SERIES_COLOR} name="Total GDP (T)" radius={[4, 4, 0, 0]} />
    ),
    composed: (
      <>
        <Area
          yAxisId="left"
          type="monotone"
          dataKey="totalGdp"
          stroke={GDP_SERIES_COLOR}
          strokeWidth={2.5}
          fillOpacity={1}
          fill="url(#gdpColor)"
          name="Total GDP (T)"
        />
        <Bar
          yAxisId="right"
          dataKey="gdpGrowth"
          fill={GROWTH_SERIES_COLOR}
          name="Growth rate %"
          radius={[2, 2, 0, 0]}
        />
      </>
    ),
  };

  return (
    <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
      {(chartType === "area" || isComposed) && (
        <defs>
          <linearGradient id="gdpColor" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor={GDP_SERIES_COLOR} stopOpacity={0.2} />
            <stop offset="95%" stopColor={GDP_SERIES_COLOR} stopOpacity={0} />
          </linearGradient>
        </defs>
      )}
      <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--color-separator)" />
      <XAxis dataKey="date" axisLine={false} tickLine={false} tick={FACET_AXIS_TICK} />
      <YAxis
        yAxisId={isComposed ? "left" : undefined}
        axisLine={false}
        tickLine={false}
        tick={FACET_AXIS_TICK}
      />
      {isComposed && (
        <YAxis
          yAxisId="right"
          orientation="right"
          axisLine={false}
          tickLine={false}
          tick={FACET_AXIS_TICK}
        />
      )}
      <ChartTooltip content={<ChartTooltipContent />} />
      {series[chartType]}
    </ComposedChart>
  );
}

interface TabProps {
  country: CountryData;
  formatCurrency: (value: number) => string;
}

function GdpOverview({ country, stats, formatCurrency }: TabProps & { stats: GdpStats | null }) {
  const tier = findTier(country.currentGdpPerCapita);

  return (
    <MetricModalLayout variant="economy">
      <MetricModalLayout.MainArea>
        <MetricModalLayout.Panel
          icon={BarChart3}
          title="GDP performance"
          subtitle="Growth, swings and range over the last five years."
          contentClassName="flex flex-1 flex-col justify-center"
        >
          <MetricModalLayout.TileGrid columns="grid-cols-2 md:grid-cols-3">
            <MetricModalLayout.Tile
              labelStyle="footnote"
              value={percentOrNA(stats?.avgGrowth, 2)}
              label="Average annual growth"
            />
            <MetricModalLayout.Tile
              labelStyle="footnote"
              value={percentOrNA(stats?.volatility, 2)}
              label="Growth volatility"
            />
            <MetricModalLayout.Tile
              labelStyle="footnote"
              tone="text-green"
              value={stats ? formatCurrency(stats.maxGdp * 1e12) : "–"}
              label="Peak GDP"
            />
            <MetricModalLayout.Tile
              labelStyle="footnote"
              tone={
                stats?.totalGrowth != null && stats.totalGrowth < 0
                  ? "text-destructive"
                  : "text-green"
              }
              value={stats?.totalGrowth == null ? "–" : signedPercent(stats.totalGrowth)}
              label="Total growth"
            />
            <MetricModalLayout.Tile
              labelStyle="footnote"
              value={percentOrNA(stats?.largestDecline, 1)}
              label="Largest decline"
            />
            <MetricModalLayout.Tile
              labelStyle="footnote"
              value={stats?.dataPoints || 0}
              label="Data points"
            />
          </MetricModalLayout.TileGrid>
        </MetricModalLayout.Panel>
      </MetricModalLayout.MainArea>

      <MetricModalLayout.Sidebar>
        <MetricModalLayout.StatCard
          label="Current GDP"
          value={(country.currentTotalGdp || 0) / 1e12}
          prefix="$"
          suffix=" T"
          decimalPlaces={2}
          icon={DollarSign}
          variant="economy"
        />
        <MetricModalLayout.StatCard
          label="GDP per capita"
          value={country.currentGdpPerCapita || 0}
          prefix="$"
          icon={Calculator}
          variant="economy"
        />
        <MetricModalLayout.StatCard
          label="GDP growth"
          value={(country.calculatedStats?.totalGdpGrowth ?? 0) * 100}
          suffix="%"
          decimalPlaces={2}
          icon={LineChart}
          variant="economy"
        />
        <MetricModalLayout.Classification
          bordered={false}
          label="Economic tier"
          description="Determines national economic classification, simulation capacities, and growth caps."
        >
          <Badge className={`text-headline ${tier.current?.color}`} variant="secondary">
            {country.economicTier ? sentenceCase(country.economicTier) : "Unknown"}
          </Badge>
        </MetricModalLayout.Classification>
      </MetricModalLayout.Sidebar>
    </MetricModalLayout>
  );
}

function GdpTrends({
  data,
  chartType,
  stats,
  formatCurrency,
}: Pick<TabProps, "formatCurrency"> & {
  data: GdpPoint[];
  chartType: ChartType;
  stats: GdpStats | null;
}) {
  if (data.length === 0) {
    return (
      <MetricModalLayout.Empty
        icon={LineChart}
        message="No historical data available"
        hint="GDP history is recorded as the economy updates."
      />
    );
  }

  return (
    <MetricModalLayout variant="economy">
      <MetricModalLayout.MainArea>
        <MetricModalLayout.Panel
          contentClassName=""
          title="GDP historical trends"
          subtitle={`GDP development over time with ${data.length} data points`}
        >
          <ChartContainer config={CHART_CONFIG} className="h-[350px] w-full">
            <GdpTrendChart data={data} chartType={chartType} />
          </ChartContainer>
        </MetricModalLayout.Panel>
      </MetricModalLayout.MainArea>

      <MetricModalLayout.Sidebar>
        <MetricModalLayout.Highlights>
          <MetricModalLayout.Highlight
            label="Average annual growth"
            value={percentOrNA(stats?.avgGrowth, 2)}
          />
          <MetricModalLayout.Highlight
            label="Peak GDP"
            tone="text-green"
            value={stats ? formatCurrency(stats.maxGdp * 1e12) : "–"}
          />
          <MetricModalLayout.Highlight
            label="Growth volatility"
            value={percentOrNA(stats?.volatility, 2)}
          />
        </MetricModalLayout.Highlights>
      </MetricModalLayout.Sidebar>
    </MetricModalLayout>
  );
}

function NextTierCard({ country, formatCurrency }: TabProps) {
  const { current, next } = findTier(country.currentGdpPerCapita);
  if (!current) return "–";

  if (!next) {
    return (
      <div className="text-center">
        <p className="text-green font-semibold">Highest tier</p>
        <p className="text-label-secondary text-footnote mt-1">
          GDP per capita is in the top classification.
        </p>
      </div>
    );
  }

  const needed = next.min - (country.currentGdpPerCapita || 0);
  return (
    <>
      <div className="mb-2 flex items-center justify-between">
        <span className="text-title-3">{sentenceCase(next.name)}</span>
      </div>
      <p className="text-label-secondary text-footnote">
        From {formatCurrency(next.min)} GDP per capita
      </p>
      <p className="text-label-secondary text-footnote mt-1">
        {needed > 0 ? `${formatCurrency(needed)} to go` : "Already qualified"}
      </p>
    </>
  );
}

function GdpComparison({
  country,
  globalStats,
  formatCurrency,
}: TabProps & { globalStats: GlobalStats | undefined }) {
  const { current, index } = findTier(country.currentGdpPerCapita);

  return (
    <MetricModalLayout variant="economy">
      <MetricModalLayout.MainArea>
        <MetricModalLayout.Panel
          contentClassName=""
          icon={Info}
          title="Economic tier analysis"
          subtitle="Where GDP per capita places the economy, and what the next tier needs"
        >
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <div className="space-y-3">
              <h4 className="text-headline">Current economic tier</h4>
              <Card variant="well" padding="none" className="p-4">
                <div className="mb-2">
                  <span className={`text-title-3 ${current?.color ?? ""}`}>
                    {current ? sentenceCase(current.name) : "–"}
                  </span>
                </div>
                <p className="text-label-secondary text-footnote">
                  GDP per capita {formatCurrency(country.currentGdpPerCapita || 0)}
                </p>
                <p className="text-label-secondary text-footnote mt-1">
                  {current
                    ? current.max === Infinity
                      ? `${formatCurrency(current.min)} and up`
                      : `${formatCurrency(current.min)}–${formatCurrency(current.max)}`
                    : "–"}
                </p>
              </Card>
            </div>
            <div className="space-y-3">
              <h4 className="text-headline">Next tier target</h4>
              <Card
                variant="well"
                padding="none"
                className="flex min-h-[106px] flex-col justify-center p-4"
              >
                <NextTierCard country={country} formatCurrency={formatCurrency} />
              </Card>
            </div>
          </div>
        </MetricModalLayout.Panel>
      </MetricModalLayout.MainArea>

      <MetricModalLayout.Sidebar>
        {globalStats && (
          <MetricModalLayout.Highlights className="flex h-full flex-col justify-between gap-4">
            <MetricModalLayout.Highlight
              label="vs global average GDP per capita"
              value={
                country.currentGdpPerCapita && globalStats.avgGdpPerCapita > 0
                  ? signedPercent(
                      (country.currentGdpPerCapita / globalStats.avgGdpPerCapita - 1) * 100
                    )
                  : "–"
              }
              note={`Average ${formatCurrency(globalStats.avgGdpPerCapita)}`}
            />
            <MetricModalLayout.Highlight
              label="Economic tier"
              value={index >= 0 ? `${index + 1} of ${GDP_TIERS.length}` : "–"}
            />
            <MetricModalLayout.Highlight
              label="Global GDP share"
              value={
                country.currentTotalGdp && globalStats.totalGdp > 0
                  ? `${((country.currentTotalGdp / globalStats.totalGdp) * 100).toFixed(3)}%`
                  : "–"
              }
              note={`World GDP ${formatCurrency(globalStats.totalGdp)}`}
            />
          </MetricModalLayout.Highlights>
        )}
      </MetricModalLayout.Sidebar>
    </MetricModalLayout>
  );
}

export function GdpDetailsModal({ isOpen, onClose, countryId, countryName }: GdpDetailsModalProps) {
  const enabled = !!countryId && isOpen;
  const {
    data: countryData,
    isLoading: countryLoading,
    refetch,
  } = api.countries.getByIdWithEconomicData.useQuery({ id: countryId }, { enabled });
  const { data: historicalData, isLoading: historicalLoading } =
    api.historical.getCountryHistory.useQuery({ countryId }, { enabled });
  // Compared within the country's own realm (the map can show another realm's nation), once it is known.
  const { data: globalStats, isLoading: globalLoading } = api.countries.getGlobalStats.useQuery(
    { realm: countryData?.realm?.slug ?? undefined },
    { enabled: isOpen && !!countryData }
  );

  const isLoading = countryLoading || historicalLoading || globalLoading;
  // Windows and labels on the country's realm clock and calendar, once the country is known.
  const realmClock = useNationClockFor(countryData ?? null);
  const clock = countryData ? realmClock : null;

  const processHistoricalData = (timeRange: TimeRange) =>
    clock
      ? filterAndSortHistory(
          historicalData,
          timeRange,
          (point, _, rawTimestamp) => toGdpPoint(point, rawTimestamp, clock.calendar),
          365,
          clock
        )
      : [];

  // Summary statistics use a 5y window, the modal's default range.
  const stats = computeGdpStats(processHistoricalData("5y"));

  const currency = countryData?.nationalIdentity?.currency || countryData?.currency || "USD";
  const formatCurrency = (value: number) => formatCompactCurrency(value, "–", currency);

  const renderTab = (tab: string, timeRange: TimeRange, chartType: ChartType) => {
    if (tab === "trends") {
      return historicalLoading || !clock ? (
        <MetricModalLayout.Loading variant="economy" mainHeight={400} sidebarCards={0} />
      ) : (
        <GdpTrends
          data={processHistoricalData(timeRange)}
          chartType={chartType}
          stats={stats}
          formatCurrency={formatCurrency}
        />
      );
    }
    if (isLoading) {
      return (
        <MetricModalLayout.Loading
          variant="economy"
          mainHeight={tab === "overview" ? 300 : 400}
          sidebarCards={tab === "overview" ? 3 : 0}
        />
      );
    }
    if (!countryData) {
      return <MetricModalLayout.Empty icon={DollarSign} message="Country data unavailable" />;
    }
    if (tab === "overview") {
      return <GdpOverview country={countryData} stats={stats} formatCurrency={formatCurrency} />;
    }
    if (tab === "comparison") {
      return (
        <GdpComparison
          country={countryData}
          globalStats={globalStats}
          formatCurrency={formatCurrency}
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
      title="GDP analysis"
      description="Growth, history and how the economy compares"
      icon={DollarSign}
      iconColor="text-label-secondary"
      tabs={TABS}
      isLoading={isLoading}
      onRefresh={() => refetch()}
      variant="economy"
      persistKey="ixstats:gdp-analysis"
      defaultTimeRange="5y"
    >
      {renderTab}
    </BaseMetricDetailsModal>
  );
}
