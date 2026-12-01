"use client";
import { Button } from "~/components/ui/button";
import React, { useState } from "react";
import { Xmark as Close, OpenNewWindow as ExternalLink } from "iconoir-react";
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
import { resolveRouteBaseSpeed } from "~/lib/economy/travel-time";
import { createUrl } from "~/lib/utils/url-utils";
import { parseWikiSource, wikiReaderPath } from "~/lib/wiki-os/config";
import { api, type RouterOutputs } from "~/trpc/react";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { Card } from "~/components/ui/card";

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

const SPATIAL_TITLES: Partial<Record<EditorFeature["type"], string>> = {
  river: "Hydrology & Course",
  lake: "Hydrology & Limnology",
};

const MIN_SPEED_KMH = 5;
const MAX_SPEED_KMH = 2000;

type TerrainSample = RouterOutputs["countryGeo"]["sampleTerrainAt"];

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

function InspectorHeader({
  feature,
  name,
  onClose,
}: {
  feature: EditorFeature;
  name: string;
  onClose?: () => void;
}) {
  const Icon = getFeatureIcon(feature.type);
  return (
    <Card className="flex items-center justify-between p-3">
      <div className="flex min-w-0 items-center gap-2">
        <div className="bg-tint-fill text-tint ring-tint/20 rounded-control flex h-8 w-8 shrink-0 items-center justify-center ring-1">
          <Icon className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="text-label text-headline truncate leading-tight">
              {name || "Untitled Feature"}
            </h3>
          </div>
          <p className="text-label-secondary text-footnote truncate capitalize">
            {feature.type === "subdivision" ? "Region" : feature.type}
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1">
        {onClose && (
          <Button
            variant="ghost"
            size="icon"
            className="text-label-secondary h-6 w-6"
            onClick={onClose}
            title="Deselect"
          >
            <Close className="h-4 w-4" />
          </Button>
        )}
      </div>
    </Card>
  );
}

function LabeledField({
  label,
  id,
  children,
}: {
  label: string;
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <span id={id} className="text-label-secondary text-caption">
        {label}
      </span>
      {children}
    </div>
  );
}

function ElevationTerrainCard({
  isLoading,
  sample,
}: {
  isLoading: boolean;
  sample: TerrainSample | undefined;
}) {
  return (
    <div className="border-separator rounded-control space-y-2 border p-2">
      <div className="flex items-center justify-between">
        <span className="text-caption text-label-secondary font-medium">Elevation & terrain</span>
        {isLoading && (
          <div className="border-separator border-t-primary h-2.5 w-2.5 animate-spin rounded-full border-2" />
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        {[
          ["Elevation", sample?.midpoint != null ? `${sample.midpoint.toLocaleString()} m` : "–"],
          ["Terrain zone", sample?.zoneName || "Lowland"],
        ].map(([label, value]) => (
          <div key={label} className="border-separator bg-fill-4 rounded-control-sm p-2">
            <span className="text-label-secondary text-footnote">{label}</span>
            <p className="text-label text-caption font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </div>

      {sample?.elevationMin != null && sample?.elevationMax != null && (
        <ReadoutRow
          className="border-separator bg-fill-4 rounded-control-sm px-2 py-1"
          label="Zone range"
          value={`${sample.elevationMin}m to ${sample.elevationMax}m`}
        />
      )}
    </div>
  );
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
  const sampleTerrain = api.countryGeo.sampleTerrainAt.useQuery(
    { lng: coords?.[0] ?? 0, lat: coords?.[1] ?? 0, realm },
    { enabled: !!coords && coords[0] !== 0 && coords[1] !== 0 }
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
        feature={feature}
        name={String(values.name ?? "")}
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
            onInternationalChange={(isInternational) =>
              commit({ isInternational }, { isInternational })
            }
            onSpeedChange={handleSpeedChange}
            onEditRoute={onEditRoute}
          />
        )}
      </InspectorSection>

      <InspectorSection title={SPATIAL_TITLES[type] ?? "Location"}>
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
              <ElevationTerrainCard
                isLoading={sampleTerrain.isLoading}
                sample={sampleTerrain.data}
              />
            )}
          </>
        )}
      </InspectorSection>

      <InspectorSection title="Wiki article">
        <LabeledField label="Article title">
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
            placeholder="Search wiki articles…"
          />
        </LabeledField>

        {fields.wikiPageTitle && (
          <a
            href={createUrl(
              wikiReaderPath(fields.wikiPageTitle, parseWikiSource(fields.wikiSource))
            )}
            target="_blank"
            rel="noreferrer"
            className="border-separator bg-fill-4 hover:bg-fill-3 text-label rounded-control text-caption flex items-center justify-center gap-2 border py-2 transition-colors"
          >
            <ExternalLink className="h-3.5 w-3.5 opacity-70" />
            <span>Open in wiki</span>
          </a>
        )}
      </InspectorSection>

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
