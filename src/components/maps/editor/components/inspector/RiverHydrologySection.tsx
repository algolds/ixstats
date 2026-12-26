"use client";
import React, { useMemo } from "react";
import type { EditorFeature } from "~/hooks/useMapEditor";
import { polylineLengthKm } from "~/lib/maps/geo-math";
import { api } from "~/trpc/react";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import type { Geometry } from "geojson";
import { routeVertices } from "~/components/maps/editor/utils/map-helpers";
import { ReadoutRow } from "./InspectorPrimitives";

interface RiverHydrologySectionProps {
  feature: EditorFeature;
}

type Coord = [number, number];

function riverLengthKm(coords: Coord[], storedLengthKm: unknown): number | null {
  if (coords.length >= 2) return polylineLengthKm(coords);
  return typeof storedLengthKm === "number" ? storedLengthKm : null;
}

const formatMeters = (m: number | null) => (m != null ? `${m.toLocaleString()} m` : "–");

function useSampledHeight(point: Coord | null): number | null {
  const realm = useMapRealm();
  const { data } = api.countryGeo.sampleTerrainAt.useQuery(
    { lng: point?.[0] ?? 0, lat: point?.[1] ?? 0, realm },
    { enabled: !!point && (point[0] !== 0 || point[1] !== 0) }
  );
  return data?.height ?? null;
}

export const RiverHydrologySection = React.memo(function RiverHydrologySection({
  feature,
}: RiverHydrologySectionProps) {
  const coords = useMemo(() => {
    const fromGeom = routeVertices(feature.geometry as Geometry | undefined);
    if (fromGeom.length > 0) return fromGeom;
    return feature.coordinates && feature.coordinates[0] !== 0 ? [feature.coordinates] : [];
  }, [feature.geometry, feature.coordinates]);

  const lengthKm = riverLengthKm(coords, feature.properties?.lengthKm);
  const sourceHeight = useSampledHeight(coords[0] ?? null);
  const mouthHeight = useSampledHeight(coords.length >= 2 ? coords.at(-1)! : null);
  const drop =
    sourceHeight != null && mouthHeight != null ? Math.max(0, sourceHeight - mouthHeight) : null;

  return (
    <>
      <ReadoutRow
        label="Length"
        value={lengthKm != null ? `${Math.round(lengthKm).toLocaleString()} km` : "–"}
      />
      <ReadoutRow label="Source height" value={formatMeters(sourceHeight)} />
      <ReadoutRow label="Mouth height" value={formatMeters(mouthHeight)} />
      <ReadoutRow label="Drop" value={formatMeters(drop)} />
    </>
  );
});
