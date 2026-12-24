"use client";

/**
 * useCountryPanelData - Fetches lightweight summary, neighbors,
 * sovereignty, wiki sections, and wiki images for the map info panel.
 * Hovering a nation on the map warms its queries (`prefetchCountry` in useMapState), so a click usually finds them.
 *
 * Wiki queries use `displayName` (from GeoJSON _displayName) as the cache key, not summary.name, so they start
 * without waiting for the summary.
 */

import { api } from "~/trpc/react";

/** Wiki content changes rarely, and each read asks a wiki */
const WIKI_QUERY_OPTS = {
  staleTime: 24 * 60 * 60_000, // 24 hours
  gcTime: 48 * 60 * 60_000, // 48 hours — survive long after panel closes
} as const;

const DB_QUERY_OPTS = {
  staleTime: 10 * 60_000, // 10 min
  gcTime: 60 * 60_000, // 1 hour
} as const;

/** `wikiTab`: the Wiki tab is open. Only it shows the page's sections and pictures, and each read asks a wiki. */
export function useCountryPanelData(
  countryId: string | null,
  displayName: string | null | undefined,
  wikiTab: boolean
) {
  const { data: summary, isLoading: summaryLoading } = api.countries.getMapSummary.useQuery(
    { countryId: countryId! },
    { enabled: !!countryId, ...DB_QUERY_OPTS }
  );

  const { data: neighbors, isLoading: neighborsLoading } = api.geoCore.getNeighbors.useQuery(
    { countryId: countryId! },
    { enabled: !!countryId, ...DB_QUERY_OPTS }
  );

  const { data: sovereignty, isLoading: sovereigntyLoading } =
    api.geoSovereignty.getCountrySovereignty.useQuery(
      { countryId: countryId! },
      { enabled: !!countryId, ...DB_QUERY_OPTS }
    );

  // Only fall back to summary.name if displayName wasn't provided.
  const wikiName = displayName ?? summary?.name ?? null;

  // The country's id reads its own wiki page (an Eurth nation's on IIWiki) instead of its name.
  const wikiInput = { countryName: wikiName!, countryId: countryId ?? undefined };

  const { data: wikiSections } = api.countries.getWikiSectionPreviews.useQuery(wikiInput, {
    enabled: wikiTab && !!wikiName,
    ...WIKI_QUERY_OPTS,
  });

  const { data: wikiImages } = api.countries.getWikiPageImages.useQuery(wikiInput, {
    enabled: wikiTab && !!wikiName,
    ...WIKI_QUERY_OPTS,
  });

  return {
    summary: summary ?? null,
    neighbors: neighbors ?? [],
    sovereignty: sovereignty ?? { sovereign: null, subjects: [] },
    wikiSections: wikiSections ?? null,
    wikiImages: wikiImages ?? null,
    isLoading: summaryLoading || neighborsLoading || sovereigntyLoading,
  };
}
