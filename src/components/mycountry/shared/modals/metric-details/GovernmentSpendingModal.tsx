"use client";

import React from "react";
import { ESTIMATED_FIGURE_NOTE } from "~/lib/economy/country-relations";
import {
  Building,
  Dollar as DollarSign,
  StatsReport as BarChart3,
  Reports as PieChart,
  Wallet,
  ScaleFrameEnlarge as Scale,
  Bank as Landmark,
  InfoCircle as Info,
} from "iconoir-react";
import { useCountryEconomicData } from "~/hooks/useCountryEconomicData";
import { api } from "~/trpc/react";
import { PieChart as RechartsPieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";
import { FacetChartTooltip } from "~/components/ui/chart";
import { FACET_CHART_COLORS } from "~/lib/design/chart-colors";
import { BaseMetricDetailsModal } from "./BaseMetricDetailsModal";
import { MetricModalLayout } from "./MetricModalLayout";
import { money, moneyScale, percent, recorded } from "~/lib/format/recorded";
import type { MetricModalTab } from "./types";

interface GovernmentSpendingModalProps {
  isOpen: boolean;
  onClose: () => void;
  countryId: string;
  countryName?: string;
}

const TABS: MetricModalTab[] = [
  { id: "overview", label: "Overview", icon: BarChart3 },
  { id: "breakdown", label: "Breakdown", icon: PieChart },
];

const SPENDING_COLORS = FACET_CHART_COLORS;

type EconomicData = ReturnType<typeof useCountryEconomicData>;
type SpendingViewProps = Pick<EconomicData, "countryData" | "economyData">;

function SpendingOverview({
  countryData,
  economyData,
  governmentBudget,
}: SpendingViewProps & { governmentBudget: number | null | undefined }) {
  const fiscal = economyData?.fiscal;
  const spending = economyData?.spending;
  const gdp = recorded(countryData?.currentTotalGdp);
  const totalBudget = recorded(governmentBudget) ?? recorded(spending?.totalSpending);
  const spendingGdpPercent =
    recorded(spending?.spendingGDPPercent) ??
    (totalBudget != null && gdp != null ? (totalBudget / gdp) * 100 : null);
  const debtRatio = recorded(fiscal?.totalDebtGDPRatio);
  const population = recorded(countryData?.currentPopulation);
  const budget = moneyScale(totalBudget);
  const balance = moneyScale(fiscal?.budgetDeficitSurplus);

  return (
    <MetricModalLayout variant="economy">
      <MetricModalLayout.MainArea>
        <MetricModalLayout.Panel
          icon={Landmark}
          title="Budget summary"
          subtitle="What the government collects, spends and owes."
          contentClassName="flex flex-1 flex-col justify-center"
        >
          <MetricModalLayout.TileGrid>
            <MetricModalLayout.Tile
              value={money(fiscal?.governmentRevenueTotal)}
              label="Tax revenue"
            />
            <MetricModalLayout.Tile
              value={percent(fiscal?.taxRevenueGDPPercent)}
              label="Revenue, share of GDP"
            />
            <MetricModalLayout.Tile
              value={money(debtRatio != null && gdp != null ? (debtRatio / 100) * gdp : null)}
              label="Public debt"
            />
            <MetricModalLayout.Tile
              value={percent(debtRatio)}
              label={
                economyData?.estimated?.totalDebtGDPRatio
                  ? `Debt to GDP (${ESTIMATED_FIGURE_NOTE.toLowerCase()})`
                  : "Debt to GDP"
              }
            />
          </MetricModalLayout.TileGrid>

          <MetricModalLayout.Note icon={Info}>
            Budget dynamics balance societal infrastructure investments with revenue collections.
            Stable surpluses build cash reserves, while persistent deficits expand public debt
            limits and require careful interest rate servicing.
          </MetricModalLayout.Note>
        </MetricModalLayout.Panel>
      </MetricModalLayout.MainArea>

      <MetricModalLayout.Sidebar>
        <MetricModalLayout.StatCard
          label="Total budget"
          value={budget.value}
          prefix="$"
          suffix={budget.suffix}
          decimalPlaces={1}
          icon={Wallet}
          variant="economy"
        />
        <MetricModalLayout.StatCard
          label="Budget, share of GDP"
          value={spendingGdpPercent}
          suffix="%"
          decimalPlaces={1}
          icon={PieChart}
          variant="economy"
        />
        <MetricModalLayout.StatCard
          label="Budget balance"
          value={balance.value}
          prefix="$"
          suffix={balance.suffix}
          decimalPlaces={1}
          icon={Scale}
          variant="economy"
        />
        <MetricModalLayout.StatCard
          label="Spending per person"
          value={totalBudget != null && population != null ? totalBudget / population : null}
          prefix="$"
          decimalPlaces={0}
          icon={DollarSign}
          variant="economy"
        />
      </MetricModalLayout.Sidebar>
    </MetricModalLayout>
  );
}

function SpendingBreakdown({ economyData }: Pick<SpendingViewProps, "economyData">) {
  const spendingCategories = (economyData?.spending?.spendingCategories ?? []) as Array<{
    category: string;
    percent?: number;
    gdpPercent?: number;
  }>;
  const categories = spendingCategories.slice(0, 8).map((cat, i) => ({
    name: cat.category,
    value: cat.percent || cat.gdpPercent || 0,
    color: SPENDING_COLORS[i % SPENDING_COLORS.length] ?? FACET_CHART_COLORS[0],
  }));

  // No recorded split (or a visitor: the allocation split is served to the owner only).
  if (categories.length === 0) {
    return <MetricModalLayout.Empty icon={PieChart} message="No spending breakdown available" />;
  }

  return (
    <MetricModalLayout variant="economy">
      <MetricModalLayout.MainArea>
        <MetricModalLayout.Panel
          title="Spending by category"
          subtitle="Budget allocation across government sectors"
          contentClassName="flex flex-1 flex-col items-center gap-6 md:flex-row"
        >
          <div className="flex h-44 w-44 shrink-0 items-center justify-center">
            <ResponsiveContainer width="100%" height="100%">
              <RechartsPieChart>
                <Pie
                  data={categories}
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={66}
                  paddingAngle={2}
                  stroke="none"
                  dataKey="value"
                  nameKey="name"
                >
                  {categories.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  content={
                    <FacetChartTooltip hideLabel valueFormatter={(val) => `${val.toFixed(1)}%`} />
                  }
                />
              </RechartsPieChart>
            </ResponsiveContainer>
          </div>

          <ul className="divide-separator/60 max-h-[220px] w-full flex-1 divide-y overflow-y-auto pr-1">
            {categories.map((category) => (
              <li
                key={category.name}
                className="text-footnote flex items-center justify-between py-2 first:pt-0 last:pb-0"
              >
                <div className="flex items-center gap-2">
                  <div
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: category.color }}
                  />
                  <span className="text-label">{category.name}</span>
                </div>
                <span className="text-label font-semibold tabular-nums">
                  {category.value.toFixed(1)}%
                </span>
              </li>
            ))}
          </ul>
        </MetricModalLayout.Panel>
      </MetricModalLayout.MainArea>
    </MetricModalLayout>
  );
}

export function GovernmentSpendingModal({
  isOpen,
  onClose,
  countryId,
  countryName,
}: GovernmentSpendingModalProps) {
  const {
    countryData,
    economyData,
    isLoading: countryLoading,
  } = useCountryEconomicData(countryId, isOpen);

  const { data: governmentData, isLoading: govLoading } = api.government.getByCountryId.useQuery(
    { countryId },
    { enabled: !!countryId && isOpen }
  );

  const isLoading = countryLoading || govLoading;

  const tabs = {
    overview: (
      <SpendingOverview
        countryData={countryData}
        economyData={economyData}
        governmentBudget={governmentData?.totalBudget}
      />
    ),
    breakdown: <SpendingBreakdown economyData={economyData} />,
  };

  return (
    <BaseMetricDetailsModal
      isOpen={isOpen}
      onClose={onClose}
      countryId={countryId}
      countryName={countryName}
      title="Government spending analysis"
      description="Budget allocation and fiscal metrics"
      icon={Building}
      iconColor="text-label-secondary"
      tabs={TABS}
      isLoading={isLoading}
      variant="economy"
    >
      {(tab) =>
        isLoading ? (
          <MetricModalLayout.Loading
            variant="economy"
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
