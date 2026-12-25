"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "~/components/ui/skeleton";
import {
  Xmark as X,
  MapPin,
  Triangle as Mountain,
  Cloud,
  WhiteFlag as Flag,
  Map,
  TemperatureHigh,
  Rain,
} from "iconoir-react";
import type { ClientPointQueryResult } from "~/lib/maps/map-point-query";
import type { PinPosition } from "~/hooks/useMapPinInfo";
import { rainSentence, temperatureSentence, type ClimateReading } from "~/lib/maps/climate-readout";
import { getZoneByColor, isLandBand } from "~/lib/maps/elevation-config";
import { formatLatLng } from "~/lib/maps/map-view-link";
import { Button } from "~/components/ui/button";
import { MapCardFrame } from "./MapCardFrame";

// Loaded on its own, so Recharts stays out of the map's first bundle; the placeholder holds its height
const ClimateChart = dynamic(() => import("./ClimateChart"), {
  ssr: false,
  loading: () => <Skeleton className="mt-1 h-36 w-full rounded-xs" />,
});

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
  /** The point's months from the realm's climate run; absent or null without one, and at sea. */
  monthlyClimate?: ClimateReading | null;
  /** The months exist but could not be read just now. */
  monthlyClimateFailed?: boolean;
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
  children,
}: {
  icon: typeof Mountain;
  label: string;
  value: string | null;
  color?: string | null;
  /** The server lookup is still pending, so an empty value may yet fill in. */
  serverLoading: boolean;
  /** Under the value, across the row. */
  children?: React.ReactNode;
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
        {children}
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

/** The two rows of the year's climate, the chart under the second; none without a reading. */
function yearRows(reading: ClimateReading | null | undefined) {
  if (!reading) return [];
  const temperature = temperatureSentence(reading);
  const rain = rainSentence(reading);
  return [
    { icon: TemperatureHigh, label: "Temperature", value: temperature },
    {
      icon: Rain,
      label: "Rain",
      value: rain,
      children: (
        <ClimateChart reading={reading} label={`Temperature ${temperature}. Rain ${rain}.`} />
      ),
    },
  ];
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
    ...yearRows(serverResult?.monthlyClimate),
    { icon: Flag, label: "Country", value: countryName },
    ...(subdivision?.name || isServerLoading
      ? [{ icon: Map, label: subdivision?.type ?? "Subdivision", value: subdivision?.name ?? null }]
      : []),
  ];

  return (
    <MapCardFrame
      label="Dropped pin details"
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

      <div className="min-h-0 overflow-y-auto">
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

        {serverResult?.monthlyClimateFailed && (
          <p className="border-separator text-label-secondary text-footnote border-t px-4 py-2">
            Temperature and rain could not be read. Try again in a moment.
          </p>
        )}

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
      </div>
    </MapCardFrame>
  );
}
