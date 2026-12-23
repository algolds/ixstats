"use client";

import type * as React from "react";
import { Clock, Filter, Xmark } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { FacetMaterial } from "~/components/ui/facet";

interface MapStatusPillsProps {
  geographyFilter: { type: "continent" | "region"; value: string } | null;
  onClearGeographyFilter: () => void;
  historicalYear: number | null;
  onReturnToPresent: () => void;
  sidePanelOpen?: boolean;
}

/**
 * Bottom-center pills for what the map is limited to, each with a way out of it: the active geography
 * filter and the historical year. Nothing shows without one (search is Halo's, see MapsHalo).
 */
export function MapStatusPills({
  geographyFilter,
  onClearGeographyFilter,
  historicalYear,
  onReturnToPresent,
  sidePanelOpen = false,
}: MapStatusPillsProps) {
  if (!geographyFilter && historicalYear === null) return null;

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
      {geographyFilter && (
        <div className="pointer-events-auto">
          <FacetMaterial
            layer="chrome"
            className="flex items-center gap-1.5 rounded-full py-1 pr-1.5 pl-3"
          >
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
          <FacetMaterial
            layer="chrome"
            className="flex items-center gap-1.5 rounded-full py-1 pr-1.5 pl-3"
          >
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
