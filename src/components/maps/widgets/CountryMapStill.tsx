"use client";

import type { ReactNode } from "react";
import { asBox, asGeometry, geometryPath, mapCropFrame } from "~/lib/maps/map-crop";
import { api } from "~/trpc/react";

/** The infobox is full width on a phone and the picture is `h-48`: about 9:5. The SVG shows all of it either way. */
const ASPECT = 1.8;
/** Wider than this, the box runs around ±180° and the outline sits in slivers at both ends. */
const MAX_SPAN = 180;

interface CountryMapStillProps {
  countryId: string;
  onOpen: () => void;
  /** The live map, for a country the still cannot draw: no outline, or one across ±180°. */
  fallback: ReactNode;
}

/**
 * CountryMapStill: a country's outline and capital drawn as SVG from the geo bundle the live map also reads, on a
 * button that opens the live map. No tiles, no MapLibre, no world layer.
 */
export function CountryMapStill({ countryId, onOpen, fallback }: CountryMapStillProps) {
  const { data, isPending } = api.countryGeo.getCountryGeoBundle.useQuery(
    { countryId },
    { staleTime: 30 * 60_000, gcTime: 2 * 60 * 60_000 }
  );
  if (isPending) return <div className="bg-fill-3 h-48" />;

  const geometry = asGeometry(data?.geometry);
  const bbox = asBox(data?.boundingBox);
  if (!geometry || !bbox || bbox[2] - bbox[0] > MAX_SPAN) return <>{fallback}</>;

  const cities: { isNationalCapital?: boolean; coordinates?: unknown }[] = data?.cities ?? [];
  const at = cities.find((c) => c.isNationalCapital)?.coordinates;
  const capital =
    Array.isArray(at) && at.length >= 2 ? { lng: Number(at[0]), lat: Number(at[1]) } : null;
  const frame = mapCropFrame("economy", { bbox, capital: null, cities: [], neighbors: [] }, ASPECT);

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open the interactive map of ${data?.displayName ?? "this country"}`}
      className="bg-fill-4 focus-visible:outline-tint relative block h-48 w-full overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2"
    >
      <svg
        aria-hidden
        viewBox={`${frame.x} ${frame.y} ${frame.w} ${frame.h}`}
        className="size-full"
      >
        <path
          d={geometryPath(geometry)}
          vectorEffect="non-scaling-stroke"
          className="fill-tint/45 stroke-label-secondary"
          style={data?.fillColor ? { fill: data.fillColor, fillOpacity: 0.45 } : undefined}
          strokeWidth={1.5}
        />
        {capital && (
          <circle cx={capital.lng} cy={-capital.lat} r={frame.w / 80} className="fill-label" />
        )}
      </svg>
      <span className="bg-surface text-label text-caption-1 rounded-control border-separator absolute right-2 bottom-2 border px-2 py-1 font-medium">
        Open map
      </span>
    </button>
  );
}
