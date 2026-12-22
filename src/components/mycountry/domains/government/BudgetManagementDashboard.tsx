"use client";

import React, { useState } from "react";
import { Badge } from "~/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { formatNumber, safeFormatCurrency, toTitleCase } from "~/lib/utils";
import { currentBudgetYear, latestBudgetYearUpTo } from "~/lib/government/budget-year";
import { formatBudgetYear } from "~/lib/realms/realm-year";
import { useNationClock } from "~/hooks/useNationClock";
import { Skeleton } from "~/components/ui/skeleton";
import type { GovernmentDepartment, BudgetAllocation, RevenueSource } from "~/types/government";
import { api } from "~/trpc/react";
import {
  REVENUE_CHART_COLORS,
  getBudgetHealthStatus,
  BudgetKeyMetrics,
  BudgetOverviewCharts,
  BudgetDepartmentList,
  BudgetRevenueAnalysis,
  BudgetHealthAnalysis,
  buildDepartmentChartData,
  buildTrendData,
  summarizeBudget,
  summarizeRevenue,
} from "./budget";
import { SegmentedControl } from "~/components/ui/segmented-control";
import type { NationalRevenue } from "~/lib/economy/national-revenue";

const VIEW_OPTIONS = [
  { value: "overview", label: "Overview" },
  { value: "departments", label: "Departments" },
  { value: "revenue", label: "Revenue" },
  { value: "analysis", label: "Analysis" },
] as const;
type BudgetView = (typeof VIEW_OPTIONS)[number]["value"];

interface BudgetManagementDashboardProps {
  countryId?: string;
  /** The nation's one revenue figure (`nationalRevenue`), the same the other Economy tabs show. */
  revenue: NationalRevenue;
  isReadOnly?: boolean;
}

/** A stored budget year as the nation's calendar labels it. */
type YearLabel = (year: number) => string;

/** The last five budget years, plus every earlier year the nation has a budget for (one carried forward). */
function YearSelect({
  value,
  currentYear,
  budgetYears,
  onChange,
  yearLabel,
}: {
  value: number;
  currentYear: number;
  budgetYears: readonly number[];
  onChange: (year: number) => void;
  yearLabel: YearLabel;
}) {
  const years = [
    ...new Set([
      ...Array.from({ length: 5 }, (_, i) => currentYear - i),
      ...budgetYears.filter((y) => y <= currentYear),
    ]),
  ].sort((a, b) => b - a);
  return (
    <Select value={String(value)} onValueChange={(v) => onChange(parseInt(v, 10))}>
      <SelectTrigger className="text-footnote h-9 w-28 tabular-nums" aria-label="Budget year">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {years.map((year) => (
          <SelectItem key={year} value={String(year)} className="tabular-nums">
            {yearLabel(year)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function NewYearBanner({
  currentYear,
  effectiveYear,
  yearLabel,
}: {
  currentYear: number;
  effectiveYear: number;
  yearLabel: YearLabel;
}) {
  return (
    <div
      role="status"
      className="rounded-control border-separator bg-fill-4 flex flex-wrap items-center justify-between gap-3 border px-4 py-3"
    >
      <p className="text-label text-body">
        A new fiscal year has begun. Your FY {yearLabel(effectiveYear)} budget stays in effect until
        you set the FY {yearLabel(currentYear)} budget.
      </p>
    </div>
  );
}

/** For a nation with no departments, or departments that never had a budget (older builders). */
function NoGovernmentBanner({ budgetOnly }: { budgetOnly: boolean }) {
  return (
    <div
      role="status"
      className="rounded-control border-separator flex flex-wrap items-center justify-between gap-3 border px-4 py-3"
    >
      <p className="text-label text-body">
        {budgetOnly
          ? "This government's departments have no budget yet. Create one to fund them."
          : "This government has no departments yet. Create its structure to set a budget and appoint a cabinet."}
      </p>
    </div>
  );
}

/**
 * The country's fetched government. `ownerView` is true when the fetched budget is the owner's (a
 * visitor's read leaves `totalBudget` out), or when the fetch found no structure for a country the
 * viewer opened in their console.
 */
function useBudgetSources(countryId?: string) {
  const { data: fetchedGov, isSuccess } = api.government.getFullByCountryId.useQuery(
    { countryId: countryId ?? "" },
    { enabled: !!countryId }
  );
  return {
    ownerView: isSuccess && (fetchedGov === null || "totalBudget" in (fetchedGov ?? {})),
    governmentStructure: fetchedGov,
    departments: (fetchedGov?.departments as GovernmentDepartment[] | undefined) ?? [],
    budgetAllocations: (fetchedGov?.budgetAllocations as BudgetAllocation[] | undefined) ?? [],
    revenueSources: (fetchedGov?.revenueSources as RevenueSource[] | undefined) ?? [],
  };
}

function BudgetTitle({
  structure,
  year,
  yearLabel,
}: {
  structure?: {
    governmentName?: string | null;
    governmentType?: string | null;
    fiscalYear?: string | null;
  } | null;
  year: number;
  yearLabel: YearLabel;
}) {
  return (
    <div className="min-w-0">
      <h3 className="text-label text-headline">
        {structure?.governmentName ?? "National"} Fiscal Budget
      </h3>
      <p className="text-label-secondary text-footnote mt-0.5">
        {structure?.governmentType ? `${toTitleCase(structure.governmentType)} • ` : ""}
        {yearLabel(year)} {structure?.fiscalYear ?? "FY"}
      </p>
    </div>
  );
}

/** The National budget, its years counted on the nation's realm clock (a skeleton until it is known). */
export function BudgetManagementDashboard(props: BudgetManagementDashboardProps) {
  const clock = useNationClock();
  if (!clock) return <Skeleton className="rounded-card h-96 w-full" aria-label="Loading budget" />;
  return (
    <BudgetManagementBody
      {...props}
      currentYear={currentBudgetYear(clock.now())}
      yearLabel={(year) => formatBudgetYear(year, clock)}
    />
  );
}

function BudgetManagementBody({
  currentYear,
  yearLabel,
  countryId,
  revenue,
  isReadOnly = false,
}: BudgetManagementDashboardProps & { currentYear: number; yearLabel: YearLabel }) {
  const { ownerView, governmentStructure, departments, budgetAllocations, revenueSources } =
    useBudgetSources(countryId);

  const [selectedView, setSelectedView] = useState<BudgetView>("overview");
  // The budget in effect is the latest year at or before the nation's current budget year: after
  // a rollover the previous year's budget stays in effect until the new one is started.
  const effectiveYear =
    latestBudgetYearUpTo(
      budgetAllocations.map((a) => a.budgetYear),
      currentYear
    ) ?? currentYear;
  const needsNewYearBudget = effectiveYear < currentYear;
  const [chosenYear, setSelectedYear] = useState<number | null>(null);
  const selectedYear = chosenYear ?? effectiveYear;

  const [overviewChartMode, setOverviewChartMode] = useState<"allocation" | "trend">("allocation");

  const yearAllocations = budgetAllocations.filter((a) => a.budgetYear === selectedYear);
  const totalBudget = governmentStructure?.totalBudget ?? 0;
  const budgetless = totalBudget <= 0 && budgetAllocations.length === 0;
  const budgetSummary = summarizeBudget(yearAllocations, departments, totalBudget);
  const { data: maintenance } = api.government.getPolicyMaintenance.useQuery(
    { countryId: countryId ?? "" },
    { enabled: !!countryId && ownerView && !isReadOnly && !!governmentStructure }
  );
  const revenueSummary = summarizeRevenue(revenue, revenueSources);

  const formatCurrency = (amount: number) =>
    safeFormatCurrency(amount, governmentStructure?.budgetCurrency, false, "USD");

  const departmentChartData = buildDepartmentChartData(yearAllocations, departments);
  const revenueChartData = revenueSummary.revenueBreakdown.map((item, idx) => ({
    name: item.category,
    value: item.amount,
    percent: item.percent,
    color: REVENUE_CHART_COLORS[idx % REVENUE_CHART_COLORS.length] ?? "var(--color-chart-1)",
  }));
  const budgetTrendData = buildTrendData(budgetAllocations).map((item) => ({
    ...item,
    year: yearLabel(Number(item.year)),
  }));

  const budgetHealth = getBudgetHealthStatus(
    revenueSummary.totalRevenue,
    budgetSummary.totalAllocated
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <BudgetTitle structure={governmentStructure} year={selectedYear} yearLabel={yearLabel} />
        <div className="flex items-center gap-3">
          <YearSelect
            value={selectedYear}
            currentYear={currentYear}
            budgetYears={budgetAllocations.map((a) => a.budgetYear)}
            onChange={setSelectedYear}
            yearLabel={yearLabel}
          />
          <Badge variant="outline" className={budgetHealth.color}>
            {budgetHealth.label}
          </Badge>
        </div>
      </div>

      {ownerView && (departments.length === 0 || budgetless) && (
        <NoGovernmentBanner budgetOnly={departments.length > 0} />
      )}

      {needsNewYearBudget && (
        <NewYearBanner
          currentYear={currentYear}
          effectiveYear={effectiveYear}
          yearLabel={yearLabel}
        />
      )}

      <BudgetKeyMetrics
        budgetSummary={budgetSummary}
        revenueSummary={revenueSummary}
        maintenanceSpent={maintenance?.[selectedYear] ?? 0}
        formatCurrency={formatCurrency}
      />

      <div className="space-y-4">
        <SegmentedControl
          size="sm"
          className="w-full"
          options={VIEW_OPTIONS}
          value={selectedView}
          onValueChange={(value) => setSelectedView(value as BudgetView)}
          asTabs
        />

        {
          {
            overview: (
              <BudgetOverviewCharts
                overviewChartMode={overviewChartMode}
                setOverviewChartMode={setOverviewChartMode}
                departmentChartData={departmentChartData}
                budgetTrendData={budgetTrendData}
                revenueChartData={revenueChartData}
                formatCurrency={formatCurrency}
              />
            ),
            departments: (
              <BudgetDepartmentList
                departments={budgetSummary.departmentAllocations}
                year={selectedYear}
                formatNumber={formatNumber}
              />
            ),
            revenue: (
              <BudgetRevenueAnalysis revenueSummary={revenueSummary} formatNumber={formatNumber} />
            ),
            analysis: (
              <BudgetHealthAnalysis
                budgetSummary={budgetSummary}
                revenueSummary={revenueSummary}
                budgetHealth={budgetHealth}
              />
            ),
          }[selectedView]
        }
      </div>
    </div>
  );
}
