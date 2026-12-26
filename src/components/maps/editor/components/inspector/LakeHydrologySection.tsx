"use client";
import { Input } from "~/components/ui/input";
import React, { useMemo, useState } from "react";
import type { EditorFeature } from "~/hooks/useMapEditor";
import { geometryAreaSqKm, ringPerimeterKm } from "~/lib/maps/geo-math";
import { calculateSimpleCentroid } from "~/lib/maps/map-utils";
import { api } from "~/trpc/react";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import type { Geometry } from "geojson";
import { ReadoutRow } from "./InspectorPrimitives";

interface LakeHydrologySectionProps {
  feature: EditorFeature;
  onUpdateFeature?: (
    updates: Record<string, string | number | boolean | null | undefined | object>
  ) => Promise<void> | void;
}

type PolygonGeometry = { type: string; coordinates: number[][][] | number[][][][] };

type Ring = [number, number][];

function extractPolygonGeometry(geom: unknown): PolygonGeometry | null {
  const g = geom as { type?: string; coordinates?: unknown } | null | undefined;
  if (g && (g.type === "Polygon" || g.type === "MultiPolygon") && Array.isArray(g.coordinates)) {
    return g as PolygonGeometry;
  }
  return null;
}

function shorelinePerimeterKm(geom: PolygonGeometry | null): number | null {
  if (geom?.type === "Polygon") {
    const [outer] = geom.coordinates as Ring[];
    return outer ? ringPerimeterKm(outer) : null;
  }
  if (geom?.type === "MultiPolygon") {
    return (geom.coordinates as Ring[][]).reduce(
      (acc, [outer]) => acc + (outer ? ringPerimeterKm(outer) : 0),
      0
    );
  }
  return null;
}

function lakeGeometryStats(polyGeom: PolygonGeometry | null, storedAreaKm2: unknown) {
  const areaKm2 = polyGeom
    ? geometryAreaSqKm(polyGeom)
    : typeof storedAreaKm2 === "number"
      ? storedAreaKm2
      : null;
  return { areaKm2, shorelineKm: shorelinePerimeterKm(polyGeom) };
}

/** Editable max-depth text buffer that re-syncs when the stored depth changes and commits on blur. */
function useMaxDepthInput(
  feature: EditorFeature,
  onUpdateFeature: LakeHydrologySectionProps["onUpdateFeature"]
) {
  const rawDepth = feature.properties?.maxDepthM;
  const currentDepth = typeof rawDepth === "number" ? rawDepth : null;
  const depthText = currentDepth == null ? "" : String(currentDepth);
  const [depthInput, setDepthInput] = useState(depthText);
  const [syncedDepth, setSyncedDepth] = useState(currentDepth);
  if (syncedDepth !== currentDepth) {
    setSyncedDepth(currentDepth);
    setDepthInput(depthText);
  }

  const handleDepthBlur = () => {
    const parsed = parseFloat(depthInput);
    const valid = parsed > 0 ? parsed : null;
    if (valid !== currentDepth) void onUpdateFeature?.({ maxDepthM: valid });
  };

  return {
    depthInput,
    setDepthInput,
    handleDepthBlur,
    parsedDepthM: parseFloat(depthInput) || currentDepth,
  };
}

function useSurfaceSample(
  polyGeom: PolygonGeometry | null,
  fallback: [number, number] | undefined
) {
  const centroid = polyGeom ? calculateSimpleCentroid(polyGeom as unknown as Geometry) : fallback;
  const realm = useMapRealm();
  return api.countryGeo.sampleTerrainAt.useQuery(
    { lng: centroid?.[0] ?? 0, lat: centroid?.[1] ?? 0, realm },
    { enabled: !!centroid && (centroid[0] !== 0 || centroid[1] !== 0) }
  );
}

/** Mean depth is roughly 0.4 * max depth for natural lakes. */
function estimateVolumeKm3(areaKm2: number | null, maxDepthM: number | null) {
  return areaKm2 && maxDepthM && maxDepthM > 0 ? areaKm2 * ((maxDepthM * 0.4) / 1000) : null;
}

const formatRounded = (value: number | null, unit: string) =>
  value != null ? `${Math.round(value).toLocaleString()} ${unit}` : "–";

function formatVolume(volumeKm3: number | null) {
  if (volumeKm3 == null) return "–";
  return volumeKm3 >= 1 ? `${volumeKm3.toFixed(2)} km³` : `${(volumeKm3 * 1000).toFixed(1)} M m³`;
}

export const LakeHydrologySection = React.memo(function LakeHydrologySection({
  feature,
  onUpdateFeature,
}: LakeHydrologySectionProps) {
  const polyGeom = useMemo(() => extractPolygonGeometry(feature.geometry), [feature.geometry]);

  const storedAreaKm2 = feature.properties?.areaSqKm;
  const { areaKm2, shorelineKm } = useMemo(
    () => lakeGeometryStats(polyGeom, storedAreaKm2),
    [polyGeom, storedAreaKm2]
  );

  const surfaceSample = useSurfaceSample(polyGeom, feature.coordinates);
  const surfaceHeight = surfaceSample.data?.height ?? null;

  const { depthInput, setDepthInput, handleDepthBlur, parsedDepthM } = useMaxDepthInput(
    feature,
    onUpdateFeature
  );
  const volumeKm3 = estimateVolumeKm3(areaKm2, parsedDepthM);

  return (
    <>
      <ReadoutRow label="Area" value={formatRounded(areaKm2, "km²")} />
      <ReadoutRow label="Shoreline" value={formatRounded(shorelineKm, "km")} />
      <ReadoutRow label="Surface height" value={formatRounded(surfaceHeight, "m")} />
      <ReadoutRow
        label="Max depth"
        value={
          <span className="flex items-center gap-1">
            <Input
              type="number"
              aria-label="Max depth (m)"
              value={depthInput}
              onChange={(e) => setDepthInput(e.target.value)}
              onBlur={handleDepthBlur}
              className="text-footnote rounded-control-sm h-6 w-16 px-2 py-0.5 text-right tabular-nums"
            />
            m
          </span>
        }
      />
      <ReadoutRow label="Volume (estimate)" value={formatVolume(volumeKm3)} />
    </>
  );
});
