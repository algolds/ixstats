"use client";
import { Button } from "~/components/ui/button";
import React, { useState } from "react";
import type { EditorFeature } from "~/hooks/useMapEditor";
import { ScrubbableCoordinateInput } from "./ScrubbableCoordinateInput";
import { GeometryActionsBar } from "./GeometryActionsBar";
import { WikiLinkWizard } from "../../WikiLinkWizard";
import { RiverHydrologySection } from "./RiverHydrologySection";
import { LakeHydrologySection } from "./LakeHydrologySection";
import { RouteInspectorSection } from "./RouteInspectorSection";
import { InspectorSection, ReadoutRow } from "./InspectorPrimitives";
import { getFeatureIcon } from "../featureTypeIcons";
import {
  FEATURE_FIELDS,
  valuesFromProperties,
  type FieldValue,
  type FieldValues,
  type FormKind,
} from "~/lib/maps/editor/feature-fields";
import { FeatureFields } from "../../inspector/FeatureFields";
import { InspectorHeader } from "../../inspector/InspectorHeader";
import { resolveRouteBaseSpeed } from "~/lib/economy/travel-time";
import { api } from "~/trpc/react";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";

export interface FeaturePropertyUpdates {
  name?: string;
  wikiPageTitle?: string | null;
  wikiSource?: string | null;
  cityType?: string;
  population?: number;
  isNationalCapital?: boolean;
  isSubdivisionCapital?: boolean;
  subdivisionId?: string | null;
  type?: string;
  level?: number;
  capital?: string;
  category?: string;
  description?: string;
  elevationMeters?: number;
  routeType?: string;
  status?: "planned" | "under_construction" | "operational" | "abandoned";
  isInternational?: boolean;
  speedKmh?: number;
  speed_kmh?: number;
  [key: string]: string | number | boolean | object | null | undefined;
}

interface FeatureInspectorProps {
  feature: EditorFeature;
  onClose?: () => void;
  onUpdateFeature: (updates: FeaturePropertyUpdates) => Promise<void> | void;
  onUpdateCoordinates?: (coords: [number, number]) => void;
  onDelete?: () => void;
  onDuplicate?: () => void;
  onCenter?: () => void;
  onPromoteCapital?: () => void;
  onSnapCoastline?: () => void;
  onReverseRoute?: () => void;
  onEditRoute?: (routeId: string) => void;
  onSplitCity?: () => void;
  onSnapBorder?: () => void;
  onCopyCoords?: () => void;
  onScatterCities?: (count: number, cityType: string, prefix: string) => void;
  onTransformRegion?: (type: "rotate" | "scale", value: number) => void;
  isPickingLocation?: boolean;
  onTogglePickLocation?: () => void;
  isMutating?: boolean;
}

const capitalise = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

const MIN_SPEED_KMH = 5;
const MAX_SPEED_KMH = 2000;

function readFields(feature: EditorFeature) {
  const p = feature.properties;
  const routeType = (p?.routeType as string) || "road";
  return {
    wikiPageTitle: (p?.wikiPageTitle as string) || undefined,
    wikiSource: (p?.wikiSource as string) || undefined,
    routeType,
    routeStatus: (p?.status as string) || "operational",
    isInternational: Boolean(p?.isInternational),
    routeSpeed: resolveRouteBaseSpeed(routeType, p?.speedKmh as number | undefined, p),
  };
}

type Fields = ReturnType<typeof readFields>;

const FORM_KINDS: ReadonlySet<FormKind> = new Set(["city", "subdivision", "poi", "peak", "river", "lake"]);
const NAME_ONLY = FEATURE_FIELDS.river[0]!;

/** The fields being typed into, reset to the stored values whenever another feature is selected. */
function useFeatureValues(feature: EditorFeature, saved: FieldValues) {
  const [values, setValues] = useState(saved);
  const [syncedFeature, setSyncedFeature] = useState(feature);
  if (syncedFeature !== feature) {
    setSyncedFeature(feature);
    setValues(saved);
  }
  return [values, setValues] as const;
}

/** Local editable copy of the feature's properties, re-read whenever the selected feature changes. */
function useFeatureFields(feature: EditorFeature) {
  const [fields, setFields] = useState(() => readFields(feature));
  const [syncedFeature, setSyncedFeature] = useState(feature);
  if (syncedFeature !== feature) {
    setSyncedFeature(feature);
    setFields(readFields(feature));
  }
  return [fields, setFields] as const;
}

export const FeatureInspector = React.memo(function FeatureInspector({
  feature,
  onClose,
  onUpdateFeature,
  onUpdateCoordinates,
  onDelete,
  onDuplicate,
  onCenter,
  onPromoteCapital,
  onSnapCoastline,
  onReverseRoute,
  onEditRoute,
  onSplitCity,
  onSnapBorder,
  onCopyCoords,
  onScatterCities,
  onTransformRegion,
  isPickingLocation = false,
  onTogglePickLocation,
  isMutating = false,
}: FeatureInspectorProps) {
  const [fields, setFields] = useFeatureFields(feature);
  const FeatureIcon = getFeatureIcon(feature.type);

  /** Applies a change locally and persists it. */
  const commit = (local: Partial<Fields>, updates: FeaturePropertyUpdates) => {
    setFields((f) => ({ ...f, ...local }));
    void onUpdateFeature(updates);
  };

  const handleRouteTypeChange = (routeType: string) => {
    const speedKmh = resolveRouteBaseSpeed(routeType);
    commit({ routeType, routeSpeed: speedKmh }, { routeType, speedKmh, speed_kmh: speedKmh });
  };

  const handleSpeedChange = (speed: number) => {
    const speedKmh = Math.max(MIN_SPEED_KMH, Math.min(MAX_SPEED_KMH, speed));
    commit({ routeSpeed: speedKmh }, { speedKmh, speed_kmh: speedKmh });
  };

  const coords = feature.coordinates;
  const realm = useMapRealm();
  const { data: terrain } = api.countryGeo.sampleTerrainAt.useQuery(
    { lng: coords?.[0] ?? 0, lat: coords?.[1] ?? 0, realm },
    { enabled: !!coords && Number.isFinite(coords[0]) && Number.isFinite(coords[1]) }
  );

  const { type } = feature;
  const kind = FORM_KINDS.has(type as FormKind) ? (type as FormKind) : null;
  const fieldDefs = kind ? FEATURE_FIELDS[kind] : [NAME_ONLY];
  const saved = kind ? valuesFromProperties(kind, feature.name, feature.properties) : { name: feature.name };
  const [values, setValues] = useFeatureValues(feature, saved);
  /** Saves one field when it differs from what is stored. */
  const commitField = (key: string, value: FieldValue) => {
    if (value === saved[key] || (key === "name" && !String(value ?? "").trim())) return;
    void onUpdateFeature({ [key]: typeof value === "string" ? value.trim() : value });
  };

  return (
    <div className="text-footnote space-y-3 select-none">
      <InspectorHeader
        icon={<FeatureIcon className="h-4 w-4" />}
        title={String(values.name ?? "") || "Untitled"}
        kind={feature.type === "subdivision" ? "Region" : capitalise(feature.type)}
        onClose={onClose}
      />

      <InspectorSection title="Details">
        <FeatureFields
          fields={fieldDefs}
          values={values}
          onChange={(key, value) => setValues((v) => ({ ...v, [key]: value }))}
          onCommit={commitField}
          disabled={isMutating}
        />

        {type === "route" && (
          <RouteInspectorSection
            feature={feature}
            routeType={fields.routeType}
            routeStatus={fields.routeStatus}
            isInternational={fields.isInternational}
            routeSpeed={fields.routeSpeed}
            onRouteTypeChange={handleRouteTypeChange}
            onStatusChange={(routeStatus) =>
              commit({ routeStatus }, { status: routeStatus as FeaturePropertyUpdates["status"] })
            }
            onInternationalChange={(isInternational) => commit({ isInternational }, { isInternational })}
            onSpeedChange={handleSpeedChange}
            onEditRoute={onEditRoute}
          />
        )}
      </InspectorSection>

      <InspectorSection title={type === "river" || type === "lake" ? "Measurements" : "Location"}>
        {type === "river" ? (
          <RiverHydrologySection feature={feature} />
        ) : type === "lake" ? (
          <LakeHydrologySection feature={feature} onUpdateFeature={onUpdateFeature} />
        ) : (
          <>
            {coords && onUpdateCoordinates && (
              <ScrubbableCoordinateInput
                coordinates={coords}
                onChange={onUpdateCoordinates}
                isPickingLocation={isPickingLocation}
                onTogglePickLocation={onTogglePickLocation}
                disabled={isMutating}
              />
            )}
            {coords && (
              <>
                <ReadoutRow
                  label="Height"
                  value={terrain?.height != null ? `${terrain.height.toLocaleString()} m` : "–"}
                />
                <ReadoutRow label="Terrain" value={terrain?.zoneName || "–"} />
              </>
            )}
          </>
        )}
      </InspectorSection>

      {type !== "subdivision" && type !== "route" && (
        <InspectorSection title="Wiki article">
          <WikiLinkWizard
            value={fields.wikiPageTitle}
            wikiSource={fields.wikiPageTitle ? fields.wikiSource : undefined}
            onChange={(wikiPageTitle, wikiSource) => {
              const nextSource = wikiPageTitle ? (wikiSource ?? "ixwiki") : undefined;
              commit(
                { wikiPageTitle, wikiSource: nextSource },
                { wikiPageTitle: wikiPageTitle || null, wikiSource: nextSource ?? null }
              );
            }}
            currentCoords={coords}
          />
        </InspectorSection>
      )}

      <InspectorSection title="Actions">
        <GeometryActionsBar
          feature={feature}
          onCenter={onCenter}
          onDuplicate={onDuplicate}
          onDelete={onDelete}
          onPromoteCapital={onPromoteCapital}
          onSnapCoastline={onSnapCoastline}
          onReverseRoute={onReverseRoute}
          onSplitCity={onSplitCity}
          onSnapBorder={onSnapBorder}
          onCopyCoords={onCopyCoords}
          onScatterCities={onScatterCities}
          onTransformRegion={onTransformRegion}
          disabled={isMutating}
        />
      </InspectorSection>
    </div>
  );
});
