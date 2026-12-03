"use client";

import React from "react";
import { City as Building } from "iconoir-react";
import { CollapsibleSection } from "./CollapsibleSection";
import { SectorBreakdownCard } from "~/components/mycountry/shared/primitives";
import { formatCompactCurrency, formatPercent } from "~/lib/utils";
import { recorded } from "~/lib/format/recorded";
import { StatGrid } from "./tabParts";
import { ESTIMATED_FIGURE_NOTE } from "~/lib/economy/country-relations";
import type { MappedEconomyData } from "~/components/mycountry/shared/primitives/CountryDataProvider";

interface GovernmentFiscalSectionProps {
  isExpanded: boolean;
  onToggle: () => void;
  economyData?: MappedEconomyData | null;
  currency: string;
}

export function GovernmentFiscalSection({
  isExpanded,
  onToggle,
  economyData,
  currency,
}: GovernmentFiscalSectionProps): React.JSX.Element {
  const fiscal = economyData?.fiscal;
  // 0 is how an unrecorded figure is stored: it reads "–", never no tax or no debt.
  const debtRatio = recorded(fiscal?.totalDebtGDPRatio);
  const gdp = recorded(economyData?.core.nominalGDP);
  const taxShare = recorded(fiscal?.taxRevenueGDPPercent);
  const interestRate = recorded(fiscal?.interestRates);
  const estimated = economyData?.estimated;
  const taxEfficiency = fiscal?.taxEfficiency ?? null;

  return (
    <CollapsibleSection
      icon={Building}
      title="Fiscal policy"
      isExpanded={isExpanded}
      onToggle={onToggle}
    >
      <StatGrid
        columns="three"
        stats={[
          {
            label: "Tax revenue, share of GDP",
            value: taxShare == null ? "–" : formatPercent(taxShare),
            detail: taxShare == null ? "Not recorded" : "Tax burden ratio",
          },
          {
            label: "Total debt",
            value: formatCompactCurrency(
              debtRatio != null && gdp != null ? gdp * (debtRatio / 100) : null,
              "–",
              currency
            ),
            detail: estimated?.totalDebtGDPRatio
              ? ESTIMATED_FIGURE_NOTE
              : debtRatio == null
                ? "Not recorded"
                : "Outstanding national debt",
          },
          {
            label: "Debt to GDP",
            value: debtRatio == null ? "–" : formatPercent(debtRatio),
            detail: estimated?.totalDebtGDPRatio
              ? ESTIMATED_FIGURE_NOTE
              : debtRatio == null
                ? "Not recorded"
                : "Relative to economic size",
          },
        ]}
      />

      <SectorBreakdownCard
        title="Prices and rates"
        subtitle="Inflation and the central bank's rate"
        layout="list"
        showProgressBars={false}
        sectors={[
          ...(taxEfficiency != null
            ? [
                {
                  id: "tax-compliance",
                  name: "Tax compliance rate",
                  value: 0,
                  percentage: Math.round(taxEfficiency * 100),
                  color: "emerald" as const,
                },
              ]
            : []),
          {
            id: "inflation",
            name: estimated?.inflationRate
              ? `Annual inflation rate, ${ESTIMATED_FIGURE_NOTE.toLowerCase()}`
              : "Annual inflation rate",
            value: 0,
            percentage: economyData?.core?.inflationRate ?? 0,
            color: "blue",
          },
          // Left out when not recorded: a 0% rate is how a missing one is stored.
          ...(interestRate != null
            ? [
                {
                  id: "interest",
                  name: "Central bank interest rate",
                  value: 0,
                  percentage: interestRate,
                  color: "indigo" as const,
                },
              ]
            : []),
        ]}
      />
    </CollapsibleSection>
  );
}
