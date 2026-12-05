"use client";

import { Skeleton } from "~/components/ui/skeleton";
import {
  Xmark as X,
  MapPin,
  Triangle as Mountain,
  Cloud,
  WhiteFlag as Flag,
  Map,
} from "iconoir-react";
import type { ClientPointQueryResult } from "~/lib/maps/map-point-query";
import type { PinPosition } from "~/hooks/useMapPinInfo";
import { getZoneByColor, isLandBand } from "~/lib/maps/elevation-config";
import { formatLatLng } from "~/lib/maps/map-view-link";
import { Button } from "~/components/ui/button";
import { FacetMaterial } from "~/components/ui/facet";
import { useIsMobile } from "~/hooks/useIsMobile";
import { SnapBottomSheet } from "./SnapBottomSheet";

interface PointInfoServerResult {
  coordinates: { lng: number; lat: number };
  elevation: {
    zoneId: string | null;
    zoneName: string | null;
    elevationMin: number | null;
    elevationMax: number | null;
    elevationLabel: string | null;
    color: string | null;
  } | null;
  /** Metres from the realm's elevation model (negative under the sea); absent or null without one. */
  elevationMetres?: number | null;
  /** `elevationMetres` is rounded to 100 m (a hand-drawn realm's heights come from bands). */
  elevationApproximate?: boolean;
  /** The unrounded height is below sea level; absent in older responses, which fall back to the sign of the metres. */
  elevationBelowSea?: boolean;
  climate: {
    climateId: string | null;
    climateName: string | null;
    color: string | null;
  } | null;
  country: {
    featureId: string;
    displayName: string;
    countryId: string | null;
    name?: string;
    slug?: string | null;
    flag?: string | null;
  } | null;
  subdivision: {
    id: string;
    name: string;
    type: string | null;
  } | null;
}

interface MapPinInfoPanelProps {
  pinPosition: PinPosition;
  clientResult: ClientPointQueryResult | null;
  serverResult: PointInfoServerResult | null;
  isServerLoading: boolean;
  serverError?: string | null;
  onClose: () => void;
}

function InfoRow({
  icon: Icon,
  label,
  value,
  color,
  serverLoading,
}: {
  icon: typeof Mountain;
  label: string;
  value: string | null;
  color?: string | null;
  /** The server lookup is still pending, so an empty value may yet fill in. */
  serverLoading: boolean;
}) {
  return (
    <div className="flex items-start gap-2 py-2">
      <Icon className="text-label-secondary mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <span className="text-footnote text-label-secondary block">{label}</span>
        {serverLoading && !value ? (
          <Skeleton className="mt-0.5 h-4 w-24 rounded-xs" />
        ) : (
          <div className="flex items-center gap-2">
            {color && (
              <span
                className="border-separator inline-block h-3 w-3 rounded-xs border"
                style={{ backgroundColor: color.slice(0, 7) }}
              />
            )}
            <span className="text-label text-body font-medium">{value ?? "Unknown"}</span>
          </div>
        )}
      </div>
    </div>
  );
}

const firstDefined = <T,>(...values: (T | null | undefined)[]): T | null =>
  values.find((v) => v != null) ?? null;

type ClientProps = Record<string, unknown> | null | undefined;
type ServerResult = PointInfoServerResult | null;

/** Server (PostGIS) values win; the instant client-side lookup fills in until they arrive. */
function resolveElevation(server: ServerResult, props: ClientProps) {
  const fill = (props?.fill as string) ?? null;
  // Derive the elevation zone from the fill colour when metadata isn't available (a land-only band has none)
  const zone = fill && !isLandBand(props) ? getZoneByColor(fill) : null;
  return {
    zoneName: firstDefined(server?.elevation?.zoneName, props?.zoneName as string, zone?.zoneName),
    label: firstDefined(
      server?.elevation?.elevationLabel,
      props?.elevationLabel as string,
      zone && `${zone.elevationMin}-${zone.elevationMax}m`
    ),
    color: firstDefined(server?.elevation?.color, fill),
  };
}

function resolveCountryName(server: ServerResult, props: ClientProps) {
  return firstDefined(
    server?.country?.name,
    server?.country?.displayName,
    props?.displayName as string,
    props?.featureId as string
  );
}

function resolveClimate(server: ServerResult, props: ClientProps) {
  return {
    name: firstDefined(server?.climate?.climateName, props?.climateName as string),
    color: firstDefined(server?.climate?.color, props?.fill as string),
  };
}

export default function MapPinInfoPanel({
  pinPosition,
  clientResult,
  serverResult,
  isServerLoading,
  serverError,
  onClose,
}: MapPinInfoPanelProps) {
  const isMobile = useIsMobile();
  const elevation = resolveElevation(serverResult, clientResult?.altitude?.properties);
  const climate = resolveClimate(serverResult, clientResult?.climate?.properties);
  const countryName = resolveCountryName(serverResult, clientResult?.political?.properties);
  const subdivision = serverResult?.subdivision;
  const { zoneName, label } = elevation;
  const metres = serverResult?.elevationMetres;
  const approximate = serverResult?.elevationApproximate ? "about " : "";
  const height = metres == null ? null : `${approximate}${Math.round(metres).toLocaleString()} m`;
  const belowSea = serverResult?.elevationBelowSea ?? (metres != null && metres < 0);
  const elevationValue =
    metres != null && belowSea
      ? `Sea floor (${height})`
      : zoneName
        ? `${zoneName} (${height ?? label ?? ""})`.replace(" ()", "")
        : height;

  const rows = [
    {
      icon: Mountain,
      label: "Elevation",
      value: elevationValue,
      color: elevation.color,
    },
    { icon: Cloud, label: "Climate", value: climate.name, color: climate.color },
    { icon: Flag, label: "Country", value: countryName },
    ...(subdivision?.name || isServerLoading
      ? [{ icon: Map, label: subdivision?.type ?? "Subdivision", value: subdivision?.name ?? null }]
      : []),
  ];

  const panelContent = (
    <>
      <div className="border-separator flex items-center justify-between border-b px-4 py-2">
        <div className="flex items-center gap-2">
          <MapPin className="text-blue h-4 w-4" aria-hidden />
          <h3 className="text-label text-headline">What's here</h3>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label="Close"
          className="text-label-secondary h-8 w-8 rounded-full"
        >
          <X aria-hidden />
        </Button>
      </div>

      <div className="border-separator border-b px-4 py-2">
        <div className="text-label-secondary text-footnote tabular-nums">
          {formatLatLng(pinPosition.lng, pinPosition.lat)}
        </div>
      </div>

      <div className="divide-separator divide-y px-4">
        {rows.map((row) => (
          <InfoRow key={row.label} serverLoading={isServerLoading} {...row} />
        ))}
      </div>

      {serverError && (
        <div className="border-separator border-t px-4 py-2">
          <span className="text-destructive text-footnote">
            Live terrain lookup failed; showing cached map layers.
          </span>
        </div>
      )}

      <div className="px-4 py-2 text-center">
        <span className="text-label-secondary text-footnote">
          Select another place to move the pin
        </span>
      </div>
    </>
  );

  if (isMobile) {
    return (
      <SnapBottomSheet
        onClose={onClose}
        peekContent={
          <div className="flex items-center gap-3">
            <MapPin className="text-blue h-5 w-5 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
              <h3 className="text-label text-headline truncate">What&apos;s here</h3>
              <span className="text-label-secondary text-footnote tabular-nums">
                {formatLatLng(pinPosition.lng, pinPosition.lat)}
              </span>
            </div>
          </div>
        }
      >
        {panelContent}
      </SnapBottomSheet>
    );
  }

  return (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      role="complementary"
      aria-label="Dropped pin details"
      className="absolute top-0 right-0 z-20 hidden h-full w-96 sm:block"
    >
      <FacetMaterial layer="chrome" className="flex h-full flex-col overflow-y-auto rounded-none">
        {panelContent}
      </FacetMaterial>
    </div>
  );
}
