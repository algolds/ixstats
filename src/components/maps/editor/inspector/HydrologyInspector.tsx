"use client";

import { useEffect, useState } from "react";
import type { FeatureCollection } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { SeaWaves } from "iconoir-react";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { useRealmPlanetRadius } from "~/components/maps/core/hooks/useRealmMapDisplay";
import { Button } from "~/components/ui/button";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { useNotify } from "~/hooks/useNotify";
import { EARTH_RADIUS_KM } from "~/lib/maps/planet";
import { api } from "~/trpc/react";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";
import { upsertGeoJSONLayers, type SourcelessLayer } from "../utils/map-helpers";
import { InspectorHeader } from "./InspectorHeader";

const PREVIEW = "editor-hydrology-preview";
const LAYERS: SourcelessLayer[] = [
  {
    id: `${PREVIEW}-lakes`,
    type: "fill",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": "#0284c7", "fill-opacity": 0.45 },
  },
  {
    id: `${PREVIEW}-rivers`,
    type: "line",
    filter: ["==", ["geometry-type"], "LineString"],
    paint: {
      "line-color": "#0284c7",
      "line-width": ["interpolate", ["linear"], ["get", "areaKm2"], 2000, 1, 200000, 3],
    },
  },
];

/** How far around the click rivers are looked for, on an Earth-sized planet; scaled to the realm's. */
const REACH_KM = 800;
/** Smallest catchment shown, km² on an Earth-sized planet */
const DENSITY = { major: 50_000, more: 10_000, all: 2_000 } as const;
type Density = keyof typeof DENSITY;
const DENSITY_OPTIONS = [
  { value: "major", label: "Major" },
  { value: "more", label: "More" },
  { value: "all", label: "All" },
] as const;

/** Outside the component: the React Compiler skips functions with try/catch */
function drawPreview(map: MapLibreMap, data: FeatureCollection) {
  try {
    upsertGeoJSONLayers(map, PREVIEW, data, LAYERS);
  } catch {
    // Style may be reloading
  }
}

function clearPreview(map: MapLibreMap) {
  try {
    for (const layer of LAYERS) if (map.getLayer(layer.id)) map.removeLayer(layer.id);
    if (map.getSource(PREVIEW)) map.removeSource(PREVIEW);
  } catch {
    // Map may already be torn down
  }
}

interface HydrologyInspectorProps {
  map: MapLibreMap | null;
  center: [number, number];
  canRecompute: boolean;
  onDone: () => void;
}

/**
 * "Generate rivers here": the rivers and lakes the realm's relief drains into around the click, read from its stored
 * drainage and previewed on the map, then added as realm water in one History entry.
 */
export function HydrologyInspector({ map, center, canRecompute, onDone }: HydrologyInspectorProps) {
  const realm = useMapRealm();
  const planetKm = useRealmPlanetRadius(realm);
  const notify = useNotify();
  const utils = api.useUtils();
  const [density, setDensity] = useState<Density>("more");
  const { data: terrain } = api.geoEditor.terrainUpdateStatus.useQuery(
    { realm },
    { refetchInterval: (q) => (q.state.data?.updating ? 4000 : false) }
  );
  const updating = !!terrain?.updating;
  const { data, isLoading } = api.geoEditor.hydrologyNear.useQuery(
    {
      realm,
      center,
      radiusKm: Math.round((REACH_KM * planetKm) / EARTH_RADIUS_KM),
      minAreaKm2: DENSITY[density],
    },
    { refetchInterval: updating ? 5000 : false }
  );
  const ready = data?.status === "ready" ? data : null;

  useEffect(() => {
    if (!map || !ready) return;
    drawPreview(map, {
      type: "FeatureCollection",
      features: [
        ...ready.rivers.map((r) => ({
          type: "Feature" as const,
          properties: { areaKm2: r.areaKm2 },
          geometry: { type: "LineString" as const, coordinates: r.coordinates },
        })),
        ...ready.lakes.map((ring) => ({
          type: "Feature" as const,
          properties: {},
          geometry: { type: "Polygon" as const, coordinates: [ring] },
        })),
      ],
    });
    return () => clearPreview(map);
  }, [map, ready]);

  const apply = api.geoEditor.applyGeneratedHydrology.useMutation({
    onSuccess: (res) => {
      void utils.geoFeatures.listRealmWaterAndRoutes.invalidate();
      void utils.geoEditor.hydrologyNear.invalidate();
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      invalidateMapViews(utils, { list: true });
      notify.success(
        `Added ${res.rivers} rivers and ${res.lakes} lakes`,
        "One Revert in History removes them."
      );
      onDone();
    },
    onError: (e) => notify.error("Could not add the rivers", e.message),
  });
  const recompute = api.geoEditor.recomputeDrainage.useMutation({
    onSuccess: () => void utils.geoEditor.terrainUpdateStatus.invalidate(),
    onError: (e) => notify.error("Could not start the rebuild", e.message),
  });

  const count = ready ? ready.rivers.length + ready.lakes.length : 0;
  return (
    <div>
      <InspectorHeader
        icon={<SeaWaves className="h-4 w-4" />}
        title="Rivers from the relief"
        kind="Generated hydrology"
        onClose={onDone}
      />
      <div className="space-y-3 p-3">
        {data?.status === "missing" && (
          <>
            <p className="text-footnote text-label-secondary">
              {updating
                ? "The relief is rebuilding. Rivers and lakes appear here when it finishes."
                : "Rivers and lakes have not been worked out for this relief yet."}
            </p>
            {canRecompute && !updating && (
              <Button
                variant="outline"
                size="sm"
                disabled={recompute.isPending}
                onClick={() => recompute.mutate({ realm })}
              >
                Work them out
              </Button>
            )}
          </>
        )}
        {(isLoading || ready) && (
          <>
            <SegmentedControl
              aria-label="How many rivers"
              size="sm"
              fullWidth
              options={DENSITY_OPTIONS}
              value={density}
              onValueChange={setDensity}
            />
            <p className="text-footnote text-label-secondary tabular-nums">
              {ready
                ? `${ready.rivers.length} rivers and ${ready.lakes.length} lakes the realm does not have yet, within ${Math.round((REACH_KM * planetKm) / EARTH_RADIUS_KM).toLocaleString()} km.`
                : "Reading the drainage…"}
            </p>
            {updating && (
              <p className="text-caption-1 text-label-tertiary">
                The relief is rebuilding: these follow the relief before your latest edits.
              </p>
            )}
            <div className="flex gap-2">
              <Button
                className="flex-1"
                disabled={!ready || count === 0 || apply.isPending}
                onClick={() =>
                  ready &&
                  apply.mutate({
                    realm,
                    rivers: ready.rivers.map((r) => r.coordinates),
                    lakes: ready.lakes,
                  })
                }
              >
                {apply.isPending ? "Adding…" : "Add to the map"}
              </Button>
              <Button variant="ghost" onClick={onDone}>
                Cancel
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
