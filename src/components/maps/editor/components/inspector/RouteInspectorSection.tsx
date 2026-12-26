"use client";
import React, { useMemo } from "react";
import { PathArrow as Route } from "iconoir-react";
import type { EditorFeature } from "~/hooks/useMapEditor";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { OptionSelect } from "~/components/maps/shared/OptionSelect";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { ROUTE_STYLES, ROUTE_TYPE_KEYS } from "~/lib/maps/map-config";
import { calculateRouteTravelTime, getSpeedPresets } from "~/lib/economy/travel-time";
import { ReadoutRow } from "./InspectorPrimitives";

const ROUTE_TYPE_OPTIONS = ROUTE_TYPE_KEYS.map((key) => ({
  value: key,
  label: ROUTE_STYLES[key]?.label ?? key,
}));

const ROUTE_STATUS_OPTIONS = [
  { value: "operational", label: "Operational" },
  { value: "under_construction", label: "Under construction" },
  { value: "planned", label: "Planned" },
  { value: "abandoned", label: "Abandoned" },
];

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <span className="text-label-secondary text-caption">{label}</span>
      {children}
    </div>
  );
}

function TravelFields({
  feature,
  routeType,
  routeSpeed,
  onSpeedChange,
}: {
  feature: EditorFeature;
  routeType: string;
  routeSpeed: number;
  onSpeedChange: (speed: number) => void;
}) {
  const props = feature.properties;
  const travelTime = useMemo(() => {
    const lengthKm = typeof props?.lengthKm === "number" ? props.lengthKm : 0;
    const terrainDifficulty =
      typeof props?.terrainDifficulty === "number" ? props.terrainDifficulty : 0;
    const stopsCount = Array.isArray(props?.stops) ? props.stops.length : 2;
    return calculateRouteTravelTime({
      lengthKm,
      speedKmh: routeSpeed,
      routeType,
      terrainDifficulty,
      stopsCount,
      properties: props,
    });
  }, [props, routeSpeed, routeType]);
  const presets = getSpeedPresets(routeType);

  if (travelTime.isInstantaneous) return <ReadoutRow label="Travel time" value="Instant" />;
  return (
    <>
      <Field label="Speed (km/h)">
        <Input
          type="number"
          aria-label="Speed (km/h)"
          min={5}
          max={1200}
          step={5}
          key={routeSpeed}
          defaultValue={routeSpeed}
          onBlur={(e) => {
            const speed = parseInt(e.target.value, 10);
            if (speed && speed !== routeSpeed) onSpeedChange(speed);
          }}
          className="text-footnote rounded-control-sm h-7 w-24 px-2 tabular-nums"
        />
        {presets.length > 0 && (
          <ToggleGroup
            type="single"
            disallowEmpty
            variant="outline"
            size="sm"
            aria-label="Speed presets"
            className="pt-1"
            value={String(routeSpeed)}
            onValueChange={(v) => v && onSpeedChange(Number(v))}
          >
            {presets.map((speed) => (
              <ToggleGroupItem key={speed} value={String(speed)}>
                {speed}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </Field>
      <ReadoutRow label="Travel time" value={travelTime.formattedTime ?? "–"} />
      <ReadoutRow label="Average speed" value={`${travelTime.effectiveSpeedKmh} km/h`} />
      <ReadoutRow
        label="Stops"
        value={travelTime.dwellTimeMinutes ? `+${travelTime.dwellTimeMinutes} min` : "None"}
      />
    </>
  );
}

interface RouteInspectorSectionProps {
  feature: EditorFeature;
  routeType: string;
  routeStatus: string;
  isInternational: boolean;
  routeSpeed: number;
  onRouteTypeChange: (type: string) => void;
  onStatusChange: (status: string) => void;
  onInternationalChange: (value: boolean) => void;
  onSpeedChange: (speed: number) => void;
  onEditRoute?: (routeId: string) => void;
}

export function RouteInspectorSection({
  feature,
  routeType,
  routeStatus,
  isInternational,
  routeSpeed,
  onRouteTypeChange,
  onStatusChange,
  onInternationalChange,
  onSpeedChange,
  onEditRoute,
}: RouteInspectorSectionProps) {
  const lengthKm = feature.properties?.lengthKm;
  return (
    <div className="space-y-2">
      <Field label="Type">
        <OptionSelect
          aria-label="Route type"
          size="sm"
          value={routeType}
          onValueChange={onRouteTypeChange}
          options={ROUTE_TYPE_OPTIONS}
        />
      </Field>

      <Field label="Status">
        <OptionSelect
          aria-label="Status"
          value={routeStatus}
          onValueChange={onStatusChange}
          options={ROUTE_STATUS_OPTIONS}
          size="sm"
          className="w-full"
        />
      </Field>

      <label className="flex cursor-pointer items-center gap-2 pt-0.5">
        <Checkbox
          checked={isInternational}
          onCheckedChange={(c) => onInternationalChange(c === true)}
        />
        <span className="text-label text-caption">International</span>
      </label>

      <TravelFields
        feature={feature}
        routeType={routeType}
        routeSpeed={routeSpeed}
        onSpeedChange={onSpeedChange}
      />

      {typeof lengthKm === "number" && (
        <ReadoutRow label="Length" value={`${lengthKm.toFixed(1)} km`} />
      )}

      {onEditRoute && (
        <Button
          variant="secondary"
          size="sm"
          type="button"
          className="w-full"
          onClick={() => onEditRoute(feature.id)}
        >
          <Route className="size-4" aria-hidden />
          Edit path
        </Button>
      )}
    </div>
  );
}
