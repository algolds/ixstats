"use client";

import { api, type RouterOutputs } from "~/trpc/react";
import { sentenceCase } from "~/lib/format/sentence-case";
import { formatCurrency, formatPercent } from "~/lib/utils/format-utils";
import { CardSection, Facts } from "./Facts";
import { PageState } from "./PageState";
import type { CardPageProps } from "./pages";

const RECENT = { staleTime: 10 * 60_000 };

const money = (amount: number | null) => (amount === null ? null : formatCurrency(amount));

/** A growth rate stored as a decimal: 0.024 to "+2.4%". */
const growth = (rate: number | null) =>
  rate === null ? null : `${rate > 0 ? "+" : ""}${formatPercent(rate * 100)}`;

/** "GDP Growth" to "GDP growth", and GDP per capita by the name the figures above give it. */
const rankingLabel = (category: string) =>
  category === "GDP per Capita"
    ? "GDP per person"
    : category.replace(/ [A-Z][a-z]+/g, (word) => word.toLowerCase());

const economyRows = (facts: RouterOutputs["countries"]["getMapSummary"]) => [
  { label: "GDP", value: money(facts.totalGdp) },
  { label: "GDP per person", value: money(facts.gdpPerCapita) },
  { label: "Growth", value: growth(facts.gdpGrowth) },
  { label: "Economic tier", value: facts.economicTier ? sentenceCase(facts.economicTier) : null },
];

/** The Economy page: the nation's figures and where they rank. */
export function EconomyPage({ nation: { countryId } }: CardPageProps) {
  const summary = api.countries.getMapSummary.useQuery({ countryId }, RECENT);
  const rankings = api.mycountry.getRankings.useQuery({ countryId }, RECENT);

  return (
    <div className="space-y-5">
      <PageState
        loading={summary.isPending}
        error={summary.isError}
        subject="the economy"
        onRetry={() => void summary.refetch()}
      >
        {summary.data && <Facts rows={economyRows(summary.data)} />}
      </PageState>
      <CardSection title="World rankings">
        <PageState
          loading={rankings.isPending}
          error={rankings.isError}
          subject="the world rankings"
          onRetry={() => void rankings.refetch()}
        >
          {rankings.data?.length ? (
            <Facts
              rows={rankings.data.map(({ category, global }) => ({
                label: rankingLabel(category),
                value: `#${global.position} of ${global.total}`,
              }))}
            />
          ) : (
            <p className="text-body text-label-secondary">No world rankings yet.</p>
          )}
        </PageState>
      </CardSection>
    </div>
  );
}
