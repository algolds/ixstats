"use client";

import React from "react";
import {
  Heart,
  StatsReport as BarChart3,
  InfoCircle as Info,
  Activity,
  Lullaby as Baby,
  Clock,
  Healthcare as Stethoscope,
} from "iconoir-react";
import { useCountryEconomicData } from "~/hooks/useCountryEconomicData";
import { FACET_CHART_COLORS } from "~/lib/design/chart-colors";
import { BaseMetricDetailsModal } from "./BaseMetricDetailsModal";
import type { MetricModalTab } from "./types";
import { MetricModalLayout } from "./MetricModalLayout";
import { percent, recorded } from "~/lib/format/recorded";

interface DemographicsHealthModalProps {
  isOpen: boolean;
  onClose: () => void;
  countryId: string;
  countryName?: string;
}

const TABS: MetricModalTab[] = [
  { id: "overview", label: "Overview", icon: BarChart3 },
  { id: "details", label: "Details", icon: Info },
];

const HEALTH_LEVELS = [
  { atLeast: 78, label: "Excellent", color: "text-green" },
  { atLeast: 72, label: "Good", color: "text-label" },
  { atLeast: 65, label: "Average", color: "text-yellow" },
  { atLeast: -Infinity, label: "Below average", color: "text-destructive" },
];

const NOT_RECORDED = { label: "Not recorded", color: "text-label-secondary" };

function getHealthLevel(lifeExpectancy: number) {
  if (!lifeExpectancy) return NOT_RECORDED;
  return HEALTH_LEVELS.find((level) => lifeExpectancy >= level.atLeast) ?? NOT_RECORDED;
}

type EconomicData = ReturnType<typeof useCountryEconomicData>;
type DemographicsViewProps = Pick<EconomicData, "countryData"> & {
  demographics: NonNullable<EconomicData["economyData"]>["demographics"] | undefined;
};

function DemographicsOverview({ demographics, countryData }: DemographicsViewProps) {
  const lifeExpectancy =
    recorded(demographics?.lifeExpectancy) ?? recorded(countryData?.lifeExpectancy);
  const healthLevel = lifeExpectancy == null ? null : getHealthLevel(lifeExpectancy);
  const birthRate = recorded(demographics?.birthRate);
  const deathRate = recorded(demographics?.deathRate);
  // Per 1,000 people; "–" when not recorded (a migration rate of 0 is not recorded either).
  const perThousand = (rate: number | null | undefined) => {
    const v = rate == null || !Number.isFinite(rate) ? null : rate;
    return v == null ? "–" : `${v.toFixed(1)} per 1,000`;
  };

  return (
    <MetricModalLayout variant="demographics">
      <MetricModalLayout.MainArea>
        <MetricModalLayout.Panel
          icon={Activity}
          title="Health and vitality"
          subtitle="Births, deaths and movement, per 1,000 people a year."
          contentClassName="flex flex-1 flex-col justify-center"
        >
          <MetricModalLayout.TileGrid>
            <MetricModalLayout.Tile
              valueClassName="tabular-nums"
              value={perThousand(deathRate)}
              label="Death rate"
            />
            <MetricModalLayout.Tile
              valueClassName="tabular-nums"
              value={perThousand(
                birthRate != null && deathRate != null ? birthRate - deathRate : null
              )}
              label="Natural growth"
            />
            <MetricModalLayout.Tile
              valueClassName="tabular-nums"
              value={perThousand(recorded(demographics?.migrationRate))}
              label="Migration rate"
            />
            <MetricModalLayout.Tile
              valueClassName="tabular-nums"
              value={percent(demographics?.dependencyRatio, 0)}
              label="Dependency ratio"
            />
          </MetricModalLayout.TileGrid>

          <MetricModalLayout.Note icon={Info}>
            Health and demographics track the vitality of the population. A balanced median age
            supports stable labor pipelines, while natural population growth sustains
            resource-consumption curves and tax bases.
          </MetricModalLayout.Note>
        </MetricModalLayout.Panel>
      </MetricModalLayout.MainArea>

      <MetricModalLayout.Sidebar>
        <MetricModalLayout.StatCard
          label="Life expectancy"
          value={lifeExpectancy}
          suffix=" years"
          decimalPlaces={1}
          icon={Heart}
          variant="demographics"
        />
        <MetricModalLayout.StatCard
          label="Birth rate, per 1,000"
          value={birthRate}
          decimalPlaces={1}
          icon={Baby}
          variant="demographics"
        />
        <MetricModalLayout.StatCard
          label="Median age"
          value={recorded(demographics?.medianAge) ?? recorded(countryData?.medianAge)}
          suffix=" years"
          decimalPlaces={1}
          icon={Clock}
          variant="demographics"
        />
        <MetricModalLayout.Classification
          label="Health status"
          value={healthLevel?.label ?? "Not recorded"}
          tone={healthLevel?.color}
          icon={Stethoscope}
          description="Read from life expectancy."
        />
      </MetricModalLayout.Sidebar>
    </MetricModalLayout>
  );
}

interface EducationLevel {
  level?: string;
  percentage?: number;
  percent?: number;
  color?: string;
}

function EducationAttainment({ levels }: { levels: EducationLevel[] }) {
  return (
    <div className="mt-8">
      <h4 className="text-label text-headline mb-3">Education attainment</h4>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {levels.slice(0, 8).map((level, i) => (
          <div key={level.level || i} className="bg-fill-3 rounded-row p-3 text-center">
            <div className="text-label text-title-3 tabular-nums">
              {(level.percentage || level.percent || 0).toFixed(0)}%
            </div>
            <div className="text-label-secondary text-footnote mt-1 flex items-center justify-center gap-1.5">
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 rounded-full"
                style={{
                  backgroundColor: level.color || FACET_CHART_COLORS[i % FACET_CHART_COLORS.length],
                }}
              />
              <span>{level.level}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function DemographicsDetails({ demographics }: Pick<DemographicsViewProps, "demographics">) {
  const ageGroups = Array.isArray(demographics?.ageDistribution)
    ? (demographics.ageDistribution as Array<{ group?: string; percent?: number }>)
    : [];
  const agePct = (match: (group: string) => boolean): string => {
    const percent = ageGroups.find((a) => a.group && match(a.group))?.percent;
    return percent ? `${percent.toFixed(0)}%` : "–";
  };
  const educationLevels = Array.isArray(demographics?.educationLevels)
    ? (demographics.educationLevels as EducationLevel[])
    : [];

  return (
    <MetricModalLayout variant="demographics">
      <MetricModalLayout.MainArea>
        <MetricModalLayout.Panel
          title="Age distribution"
          subtitle="Population breakdown by age group"
        >
          <MetricModalLayout.TileGrid>
            <MetricModalLayout.Tile
              value={agePct((g) => g.includes("0-14"))}
              label="Ages 0–14"
              labelStyle="footnote"
            />
            <MetricModalLayout.Tile
              value={agePct((g) => g.includes("15-64") || g.includes("15-"))}
              label="Ages 15–64"
              labelStyle="footnote"
            />
            <MetricModalLayout.Tile
              value={agePct((g) => g.includes("65"))}
              label="Ages 65 and over"
              labelStyle="footnote"
            />
            <MetricModalLayout.Tile
              value={percent(demographics?.dependencyRatio, 0)}
              label="Dependency ratio"
              labelStyle="footnote"
            />
          </MetricModalLayout.TileGrid>

          {educationLevels.length > 0 && <EducationAttainment levels={educationLevels} />}
        </MetricModalLayout.Panel>
      </MetricModalLayout.MainArea>

      <MetricModalLayout.Sidebar>
        <MetricModalLayout.SidePanel
          title="Societal structure"
          subtitle="Literacy, and where people live"
        >
          <MetricModalLayout.Metric
            label="Literacy rate"
            value={percent(demographics?.literacyRate)}
          />
          <MetricModalLayout.Metric
            label="Urban population"
            value={percent(demographics?.urbanRuralSplit?.urban)}
          />
          <MetricModalLayout.Metric
            label="Rural population"
            value={percent(demographics?.urbanRuralSplit?.rural)}
          />
        </MetricModalLayout.SidePanel>
      </MetricModalLayout.Sidebar>
    </MetricModalLayout>
  );
}

export function DemographicsHealthModal({
  isOpen,
  onClose,
  countryId,
  countryName,
}: DemographicsHealthModalProps) {
  const {
    countryData,
    economyData,
    isLoading: countryLoading,
  } = useCountryEconomicData(countryId, isOpen);
  const demographics = economyData?.demographics;

  const tabs = {
    overview: <DemographicsOverview demographics={demographics} countryData={countryData} />,
    details: <DemographicsDetails demographics={demographics} />,
  };

  return (
    <BaseMetricDetailsModal
      isOpen={isOpen}
      onClose={onClose}
      countryId={countryId}
      countryName={countryName}
      title="Demographics & health"
      description="Population health and quality of life metrics"
      icon={Heart}
      iconColor="text-label-secondary"
      tabs={TABS}
      isLoading={countryLoading}
      variant="demographics"
    >
      {(tab) =>
        countryLoading ? (
          <MetricModalLayout.Loading
            variant="demographics"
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
