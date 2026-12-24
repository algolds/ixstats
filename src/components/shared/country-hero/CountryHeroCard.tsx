"use client";

import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { api } from "~/trpc/react";
import { cn } from "~/lib/utils/cn";
import { Card } from "~/components/ui/card";
import { FacetMaterial } from "~/components/ui/facet";
import { FlagWatermark } from "~/components/ui/facet/identity/FlagWatermark";
import { usePanelInset } from "~/hooks/usePanelInset";
import { createVitalityRingsFromCountry } from "~/components/mycountry/primitives";
import {
  HeroSnapshotPanels,
  heroRings,
  type HeroModal,
  type HeroRing,
  type HeroSnapshotData,
} from "./HeroSnapshotPanels";

// Loaded when opened: their charts are about 150 KB, and this card reaches every wiki page through the country menu
const VitalityBreakdownModal = dynamic(
  () =>
    import("~/components/mycountry/shared/modals/VitalityBreakdownModal").then(
      (m) => m.VitalityBreakdownModal
    ),
  { ssr: false }
);
const DETAIL_MODALS = {
  gdp: dynamic(
    () =>
      import("~/components/mycountry/shared/modals/metric-details/GdpDetailsModal").then(
        (m) => m.GdpDetailsModal
      ),
    { ssr: false }
  ),
  population: dynamic(
    () =>
      import("~/components/mycountry/shared/modals/metric-details/PopulationDetailsModal").then(
        (m) => m.PopulationDetailsModal
      ),
    { ssr: false }
  ),
  government: dynamic(
    () =>
      import("~/components/mycountry/shared/modals/metric-details/GovernmentSpendingModal").then(
        (m) => m.GovernmentSpendingModal
      ),
    { ssr: false }
  ),
};

const VITALITY_KEYS = [
  "economicVitality",
  "populationWellbeing",
  "diplomaticStanding",
  "governmentalEfficiency",
] as const;

interface CountryHeroCardProps {
  countryId: string;
  countryName: string;
  /** The flag behind the card as a watermark. */
  flagUrl: string | null;
  /** The wide media stage (the live map on the dashboard, the cover photo or map on the country page); receives the width covered by the floating panel. */
  media: (ctx: { insetRight: number }) => React.ReactNode;
  /** The country's identity at the top of the panel. */
  identity: React.ReactNode;
  /** One action beside the identity (the dashboard's MyCountry button). */
  action?: React.ReactNode;
  /** A row above the card's content (the dashboard's collapse button). */
  topBar?: React.ReactNode;
  /** Decoration over the whole card (the owner's neon frame on the dashboard). */
  overlay?: React.ReactNode;
  stats: HeroSnapshotData["stats"];
  /** Vitality scores to fall back on while the ring query has none (the country record). */
  vitalityFallback?: VitalityScores;
  /**
   * A full-width row under the media and panel. When given, the rings leave the panel for it:
   * it receives them and a way to open the vitality breakdown.
   */
  footer?: (ctx: { rings: HeroRing[]; openVitality: () => void }) => React.ReactNode;
  /** Inside a larger document card (the country page): no card of its own, so no glass on glass. */
  frameless?: boolean;
}

/**
 * CountryHeroCard — the country hero shared by the dashboard and the country page: a full-width
 * media stage (map or cover photo) with the identity panel floating over its right side on a
 * frosted Lens, whose figures (population, GDP, standing, approval, stability) open their detail
 * sheets, with the vitality rings in the panel or in a footer row. Every figure and sheet reads
 * public data, so visitors get the same card as the owner.
 */
export function CountryHeroCard({
  countryId,
  countryName,
  flagUrl,
  media,
  identity,
  action,
  topBar,
  overlay,
  stats,
  vitalityFallback,
  footer,
  frameless = false,
}: CountryHeroCardProps) {
  const [activeModal, setActiveModal] = useState<HeroModal | null>(null);
  const mediaBox = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const insetRight = usePanelInset(mediaBox, panel);
  const { data: activity } = api.countries.getActivityRingsData.useQuery(
    { countryId },
    { enabled: !!countryId, staleTime: 60_000 }
  );
  const ringData = activity ?? undefined;
  const rings = heroRings(ringData);
  const openVitality = () => setActiveModal("vitality");
  const Frame = frameless ? "div" : Card;

  return (
    <Frame className="relative overflow-hidden">
      <FlagWatermark src={flagUrl} />
      {overlay}
      {topBar && <div className="relative flex justify-end px-2 pt-1">{topBar}</div>}

      <div className={cn("relative grid gap-3 p-3 md:grid-cols-5", topBar && "pt-1")}>
        <div
          ref={mediaBox}
          className="border-separator rounded-row relative h-[220px] overflow-hidden border md:col-span-5 md:col-start-1 md:row-start-1 md:h-full md:min-h-[280px]"
        >
          {media({ insetRight })}
        </div>

        <FacetMaterial
          ref={panel}
          layer="lens"
          className="facet-lens-frosted rounded-row flex h-full flex-col gap-3 overflow-hidden p-3 md:col-span-2 md:col-start-4 md:row-start-1 md:m-3 md:h-auto"
        >
          <div className="flex items-start justify-between gap-2">
            {identity}
            {action}
          </div>
          <div className="min-h-0 flex-1">
            <HeroSnapshotPanels
              data={{ stats, activityRingsData: ringData }}
              countryId={countryId}
              showRings={!footer}
              onOpenModal={setActiveModal}
            />
          </div>
        </FacetMaterial>
      </div>

      {footer && (
        <div className="relative px-3 pb-3 md:px-4 md:pb-4">{footer({ rings, openVitality })}</div>
      )}

      {activeModal && (
        <HeroDetailModal
          modal={activeModal}
          countryId={countryId}
          countryName={countryName}
          ringData={ringData}
          vitalityFallback={vitalityFallback}
          onClose={() => setActiveModal(null)}
        />
      )}
    </Frame>
  );
}

type VitalityScores = Partial<Record<(typeof VITALITY_KEYS)[number], number | null>>;

/** The detail sheet behind a hero figure: the vitality breakdown, or GDP, population or government. */
export function HeroDetailModal({
  modal,
  countryId,
  countryName,
  ringData,
  vitalityFallback,
  onClose,
}: {
  modal: HeroModal;
  countryId: string;
  countryName: string;
  ringData: VitalityScores | null | undefined;
  vitalityFallback?: VitalityScores;
  onClose: () => void;
}) {
  if (modal !== "vitality") {
    const DetailModal = DETAIL_MODALS[modal];
    return <DetailModal isOpen onClose={onClose} countryId={countryId} countryName={countryName} />;
  }
  return (
    <VitalityBreakdownModal
      isOpen
      onClose={onClose}
      rings={createVitalityRingsFromCountry(
        Object.fromEntries(
          VITALITY_KEYS.map((key) => [key, ringData?.[key] ?? vitalityFallback?.[key]])
        )
      )}
      countryName={countryName}
    />
  );
}
