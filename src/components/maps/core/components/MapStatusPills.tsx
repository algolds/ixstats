"use client";

import { useEffect, useRef, useState } from "react";
import { Clock, Filter, Position, Search, Xmark } from "iconoir-react";
import { api } from "~/trpc/react";
import { parseCoordinates } from "~/lib/maps/parse-coordinates";
import { Button } from "~/components/ui/button";
import { FacetMaterial } from "~/components/ui/facet";
import { Input } from "~/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import type { MapSearchResult } from "~/components/halo/plugins/maps/MapsHalo";

interface MapStatusPillsProps {
  realm?: string;
  geographyFilter: { type: "continent" | "region"; value: string } | null;
  onClearGeographyFilter: () => void;
  historicalYear: number | null;
  onReturnToPresent: () => void;
  onSearchResult: (result: MapSearchResult) => void;
  sidePanelOpen?: boolean;
}

/**
 * Bottom-center HUD pill dock mirroring World Editor's FloatingDock:
 * - Compact on-map Search + coordinate jump trigger
 * - Dismissable active geography filter badge
 * - Dismissable historical timeline badge
 */
export function MapStatusPills({
  realm,
  geographyFilter,
  onClearGeographyFilter,
  historicalYear,
  onReturnToPresent,
  onSearchResult,
  sidePanelOpen = false,
}: MapStatusPillsProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const updateQuery = (next: string) => {
    setQuery(next);
    if (!next.trim()) setDebouncedQuery("");
  };

  const trimmedQuery = query.trim();
  useEffect(() => {
    if (!trimmedQuery) return;
    const timer = setTimeout(() => setDebouncedQuery(trimmedQuery), 180);
    return () => clearTimeout(timer);
  }, [trimmedQuery]);

  const effectiveQuery = trimmedQuery ? debouncedQuery : "";
  const parsedCoords = parseCoordinates(query);
  const { data: places = [], isFetching } = api.geoCore.searchFeatures.useQuery(
    { query: effectiveQuery, limit: 8, realm },
    { enabled: searchOpen && effectiveQuery.length >= 2 && !parsedCoords, staleTime: 30_000 }
  );

  const selectResult = (result: MapSearchResult) => {
    onSearchResult(result);
    setSearchOpen(false);
    updateQuery("");
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    if (parsedCoords) {
      e.preventDefault();
      selectResult({
        type: "coordinates",
        id: `${parsedCoords[0]},${parsedCoords[1]}`,
        name: `${parsedCoords[1].toFixed(2)}°, ${parsedCoords[0].toFixed(2)}°`,
        countryId: null,
        centroidLng: parsedCoords[0],
        centroidLat: parsedCoords[1],
      });
    } else if (places[0]) {
      e.preventDefault();
      selectResult(places[0]);
    }
  };

  const stopMapEvents = {
    onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
    onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
    onTouchStart: (e: React.TouchEvent) => e.stopPropagation(),
  };

  return (
    <div
      {...stopMapEvents}
      className={`pointer-events-none absolute bottom-14 left-1/2 z-20 flex max-w-[calc(100%-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 sm:bottom-6 ${
        sidePanelOpen ? "max-sm:hidden lg:left-[calc(50%-12rem)]" : ""
      }`}
    >
      <Popover open={searchOpen} onOpenChange={setSearchOpen}>
        <div className="pointer-events-auto">
          <FacetMaterial layer="chrome" className="rounded-full">
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-label-secondary hover:text-label h-8 gap-1.5 rounded-full px-3"
                aria-label="Search map or jump to coordinates"
              >
                <Search className="h-3.5 w-3.5" aria-hidden />
                <span className="text-footnote font-medium">Search</span>
              </Button>
            </PopoverTrigger>
          </FacetMaterial>
        </div>
        <PopoverContent
          side="top"
          align="center"
          sideOffset={8}
          className="rounded-card w-80 max-w-[calc(100vw-2rem)] p-2"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
          }}
        >
          <div className="relative">
            <Search
              className="text-label-secondary pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2"
              aria-hidden
            />
            <Input
              ref={inputRef}
              value={query}
              onChange={(e) => updateQuery(e.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder="Search place or lat, lng…"
              aria-label="Search places or coordinates"
              className="h-8 pr-7 pl-8 text-sm"
            />
            {query && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => updateQuery("")}
                aria-label="Clear search"
                className="text-label-secondary absolute top-1/2 right-1 h-6 w-6 -translate-y-1/2 rounded-full"
              >
                <Xmark className="h-3 w-3" aria-hidden />
              </Button>
            )}
          </div>

          {(parsedCoords || effectiveQuery.length >= 2) && (
            <div className="mt-2 max-h-60 space-y-0.5 overflow-y-auto">
              {parsedCoords && (
                <button
                  type="button"
                  onClick={() =>
                    selectResult({
                      type: "coordinates",
                      id: `${parsedCoords[0]},${parsedCoords[1]}`,
                      name: `${parsedCoords[1].toFixed(2)}°, ${parsedCoords[0].toFixed(2)}°`,
                      countryId: null,
                      centroidLng: parsedCoords[0],
                      centroidLat: parsedCoords[1],
                    })
                  }
                  className="hover:bg-fill-3 rounded-control-sm flex w-full items-center gap-2 px-2 py-1.5 text-left transition-colors"
                >
                  <Position className="text-tint h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="text-label text-footnote flex-1 truncate font-medium tabular-nums">
                    Jump to {parsedCoords[1].toFixed(2)}°, {parsedCoords[0].toFixed(2)}°
                  </span>
                  <span className="text-label-secondary text-caption-1">Coords</span>
                </button>
              )}

              {!parsedCoords && isFetching && (
                <p className="text-label-secondary text-footnote px-2 py-2">Searching…</p>
              )}

              {!parsedCoords && !isFetching && places.length === 0 && (
                <p className="text-label-secondary text-footnote px-2 py-2">No matching places</p>
              )}

              {!parsedCoords &&
                places.map((place) => (
                  <button
                    key={`${place.type}-${place.id}`}
                    type="button"
                    onClick={() => selectResult(place)}
                    className="hover:bg-fill-3 rounded-control-sm flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left transition-colors"
                  >
                    <span className="text-label text-footnote truncate font-medium">
                      {place.name}
                    </span>
                    <span className="text-label-secondary text-caption-1 shrink-0 capitalize">
                      {place.type}
                    </span>
                  </button>
                ))}
            </div>
          )}
        </PopoverContent>
      </Popover>

      {geographyFilter && (
        <div className="pointer-events-auto">
          <FacetMaterial layer="chrome" className="flex items-center gap-1.5 rounded-full py-1 pr-1.5 pl-3">
            <Filter className="text-tint h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="text-label text-footnote font-medium">
              {geographyFilter.type === "continent" ? "Continent" : "Region"}:{" "}
              {geographyFilter.value}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onClearGeographyFilter}
              aria-label="Clear geography filter"
              className="text-label-secondary hover:text-label h-6 w-6 rounded-full"
            >
              <Xmark className="h-3 w-3" aria-hidden />
            </Button>
          </FacetMaterial>
        </div>
      )}

      {historicalYear !== null && (
        <div className="pointer-events-auto">
          <FacetMaterial layer="chrome" className="flex items-center gap-1.5 rounded-full py-1 pr-1.5 pl-3">
            <Clock className="text-yellow h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="text-label text-footnote font-medium tabular-nums">
              Historical · Year {historicalYear}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onReturnToPresent}
              aria-label="Return to present"
              title="Return to present"
              className="text-label-secondary hover:text-label h-6 w-6 rounded-full"
            >
              <Xmark className="h-3 w-3" aria-hidden />
            </Button>
          </FacetMaterial>
        </div>
      )}
    </div>
  );
}
