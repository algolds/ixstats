"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Compass, Map as MapIcon, NavArrowRight } from "iconoir-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { EmptyState } from "~/components/ui/empty-state";
import { Skeleton } from "~/components/ui/skeleton";
import { NationAutoMaps } from "~/components/maps/widgets/NationAutoMaps";
import { api } from "~/trpc/react";
import { cn } from "~/lib/utils/cn";
import type { MapFocus } from "~/components/maps/widgets/CountryMapEmbed";

const CountryMapEmbed = dynamic(
  () =>
    import("~/components/maps/widgets/CountryMapEmbed").then((m) => ({
      default: m.CountryMapEmbed,
    })),
  { ssr: false, loading: () => <Skeleton className="size-full rounded-none" /> }
);

/**
 * TerritoryMap — the country's real territory (MapLibre embed: borders, dimmed neighbours,
 * cities, capital star) from the countryGeo bundle, or an EmptyState when the country has not
 * been drawn on the map yet. The embed shares its query cache with the profile layer.
 */
export function TerritoryMap({
  countryId,
  hasGeometry,
  isLoading,
  heightClass = "h-72",
  focus,
  className,
}: {
  countryId: string;
  hasGeometry: boolean;
  isLoading: boolean;
  heightClass?: string;
  /** Fly to a region or story pin (the Map tab's lists). */
  focus?: MapFocus | null;
  className?: string;
}) {
  const [autoMapsOpen, setAutoMapsOpen] = useState(false);
  const { data: measuredFacts } = api.geoEditor.countryMeasuredFacts.useQuery(
    { countryId },
    { enabled: hasGeometry && !isLoading, staleTime: 5 * 60 * 1000 }
  );

  if (isLoading) return <Skeleton className={cn("rounded-row w-full", heightClass, className)} />;
  if (!hasGeometry) {
    return (
      <EmptyState
        compact
        icon={<MapIcon />}
        title="Not on the map yet"
        message="This country's territory has not been drawn on the world map."
        className={cn("bg-surface-secondary rounded-row", className)}
      />
    );
  }
  return (
    <div className={cn("rounded-row border-separator relative overflow-hidden border", className)}>
      <div className="relative">
        <CountryMapEmbed
          countryId={countryId}
          height={heightClass}
          showNeighbors
          showCities
          showSubdivisions
          boundsPadding={40}
          focus={focus}
        />
        <button
          type="button"
          onClick={() => setAutoMapsOpen(true)}
          className="facet-chrome text-caption text-label focus-visible:outline-tint z-raised absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <Compass aria-hidden className="size-3.5" />
          Locator &amp; detail maps
        </button>
        <Link
          href={`/maps?country=${encodeURIComponent(countryId)}`}
          className="facet-chrome text-caption text-label focus-visible:outline-tint z-raised absolute right-3 bottom-3 inline-flex items-center gap-1 rounded-full px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          Open on map
          <NavArrowRight aria-hidden className="size-3.5" />
        </Link>
      </div>
      {measuredFacts && (
        <dl
          aria-label="Measured map facts"
          className="border-separator bg-surface-secondary text-caption-1 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t px-4 py-2.5"
        >
          {measuredFacts.measuredAreaSqKm !== null && (
            <div className="flex items-baseline gap-1.5">
              <dt className="text-label-secondary">Area</dt>
              <dd className="text-label font-medium">
                {measuredFacts.measuredAreaSqKm.toLocaleString()} km²
              </dd>
            </div>
          )}
          {measuredFacts.coastlineKm !== null && (
            <div className="flex items-baseline gap-1.5">
              <dt className="text-label-secondary">Coastline</dt>
              <dd className="text-label font-medium">
                {measuredFacts.coastlineKm.toLocaleString()} km
              </dd>
            </div>
          )}
          {measuredFacts.regionCount > 0 && (
            <div className="flex items-baseline gap-1.5">
              <dt className="text-label-secondary">Regions</dt>
              <dd className="text-label font-medium">{measuredFacts.regionCount}</dd>
            </div>
          )}
          {measuredFacts.capital && (
            <div className="flex items-baseline gap-1.5">
              <dt className="text-label-secondary">Capital</dt>
              <dd className="text-label font-medium">{measuredFacts.capital.name}</dd>
            </div>
          )}
          {measuredFacts.largestCities.length > 0 && (
            <div className="flex items-baseline gap-1.5">
              <dt className="text-label-secondary">Largest cities</dt>
              <dd className="text-label font-medium">
                {measuredFacts.largestCities
                  .slice(0, 3)
                  .map((c) => c.name)
                  .join(", ")}
              </dd>
            </div>
          )}
        </dl>
      )}
      <Dialog open={autoMapsOpen} onOpenChange={setAutoMapsOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Locator &amp; detail maps</DialogTitle>
          </DialogHeader>
          {autoMapsOpen && <NationAutoMaps countryId={countryId} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
