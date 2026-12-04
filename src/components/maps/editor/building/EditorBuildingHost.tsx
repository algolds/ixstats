"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { Map as MapLibreMap } from "maplibre-gl";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FacetMaterial } from "~/components/ui/facet";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { useRealmPlanetRadius } from "~/components/maps/core/hooks/useRealmMapDisplay";
import type { ContinentPatchMode } from "~/lib/worldgen/continent-patch";
import { EARTH_RADIUS_KM } from "~/lib/maps/planet";
import { useNotify } from "~/hooks/useNotify";
import { api } from "~/trpc/react";
import { useTraceImageOverlay, type TraceImageState } from "../hooks/useTraceImageOverlay";
import { useWorldSketchOverlay } from "../hooks/useWorldSketchOverlay";
import {
  INITIAL_BUILDING_DRAFTS,
  INITIAL_CONTINENT_DRAFT,
  QUICK_AREA_KM,
  quickAreaRing,
  type BuildingFormDrafts,
  type BuildingTab,
  type SketchRequest,
} from "./building-types";

const WorldBuildingSheet = dynamic(
  () => import("./WorldBuildingSheet").then((m) => m.WorldBuildingSheet),
  { ssr: false }
);

interface UseEditorBuildingOptions {
  isWorldMode: boolean;
  canEdit?: boolean;
  canEditCoastline?: boolean;
  map: MapLibreMap | null | undefined;
  nations: ReadonlyArray<{ featureId: string; displayName: string; countryId: string | null }>;
  countries: ReadonlyArray<{ id: string; name: string }>;
  onMapChanged: () => void;
}

/**
 * Manages Batch 3 state for `MapEditorOverlay`: trace image overlay, on-map polygon/line sketcher,
 * background `"Terrain updating"` banner, and `WorldBuildingSheet`.
 */
const NO_POINTS: Array<[number, number]> = [];

export function useEditorBuilding({
  isWorldMode,
  canEdit = true,
  canEditCoastline = true,
  map,
  nations,
  countries,
  onMapChanged,
}: UseEditorBuildingOptions) {
  const realm = useMapRealm();
  const notify = useNotify();
  const planetKm = useRealmPlanetRadius(realm);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState<BuildingTab>("nation");
  const [trace, setTrace] = useState<TraceImageState | null>(null);
  // The shape being sketched and its points change together: one state
  const [sketch, setSketch] = useState<{
    target: SketchRequest;
    points: Array<[number, number]>;
  } | null>(null);
  const sketchTarget = sketch?.target ?? null;
  const sketchPoints = sketch?.points ?? NO_POINTS;
  const [drafts, setDrafts] = useState<BuildingFormDrafts>(INITIAL_BUILDING_DRAFTS);
  const traceUrlRef = useRef<string | null>(null);
  useEffect(() => {
    traceUrlRef.current = trace?.url ?? null;
  }, [trace?.url]);

  useEffect(() => {
    return () => {
      if (traceUrlRef.current?.startsWith("blob:")) {
        URL.revokeObjectURL(traceUrlRef.current);
      }
    };
  }, []);

  const { data: terrainStatus } = api.geoEditor.terrainUpdateStatus.useQuery(
    { realm },
    {
      enabled: isWorldMode && canEdit,
      refetchInterval: (query) => (query.state.data?.updating ? 4000 : false),
    }
  );

  const utils = api.useUtils();
  const recompute = api.geoEditor.recomputeDrainage.useMutation({
    onSuccess: () => void utils.geoEditor.terrainUpdateStatus.invalidate(),
    onError: (e) => notify.error("Could not start the rebuild", e.message),
  });
  /** Rebuilds the relief in the background (the Terrain updating banner), which works the drainage out again */
  const recomputeDrainage = () => recompute.mutate({ realm });

  useTraceImageOverlay(map, trace);

  const addSketchPoint = (coord: [number, number]) =>
    setSketch((prev) => prev && { ...prev, points: [...prev.points, coord] });

  useWorldSketchOverlay(
    map,
    !!sketchTarget && !sheetOpen,
    sketchTarget?.kind ?? "polygon",
    sketchPoints,
    addSketchPoint
  );

  const openSheet = (tab: BuildingTab) => {
    setSheetTab(tab);
    setSheetOpen(true);
  };

  const setContinentMode = (mode: ContinentPatchMode) =>
    setDrafts((d) => ({ ...d, continent: { ...(d.continent ?? INITIAL_CONTINENT_DRAFT), mode } }));

  /** Draws a shape on the map for a tab; a right-click passes the click as its first point */
  const startSketch = (req: SketchRequest, first?: [number, number]) => {
    if (req.mode) setContinentMode(req.mode);
    setSketch({ target: req, points: first ? [first] : [] });
    setSheetOpen(false);
  };

  const quickSketch = (
    req: SketchRequest,
    center: [number, number],
    radiusKm: number,
    baseKm: number
  ) =>
    setSketch({
      target: { ...req, quick: { center, radiusKm, baseKm } },
      points: quickAreaRing(center, radiusKm, planetKm),
    });

  /** A ready-made area around a right-click, opened in the Continent creator (which previews it) */
  const startQuickArea = (center: [number, number], mode: ContinentPatchMode) => {
    setContinentMode(mode);
    const label = mode === "new-continent" ? "New continent area" : "Terrain area";
    const km = (QUICK_AREA_KM * planetKm) / EARTH_RADIUS_KM;
    quickSketch({ tab: "continent", kind: "polygon", label }, center, km, km);
    openSheet("continent");
  };

  const resizeQuick = (radiusKm: number) => {
    const quick = sketchTarget?.quick;
    if (sketchTarget && quick) quickSketch(sketchTarget, quick.center, radiusKm, quick.baseKm);
  };

  const clearSketch = () => setSketch(null);

  const fitTraceToView = (): [number, number, number, number] | null => {
    if (!map) return null;
    const b = map.getBounds();
    return [
      Math.round(b.getWest() * 100) / 100,
      Math.round(b.getSouth() * 100) / 100,
      Math.round(b.getEast() * 100) / 100,
      Math.round(b.getNorth() * 100) / 100,
    ];
  };

  const banner = (
    <>
      {terrainStatus?.updating && (
        <FacetMaterial
          layer="chrome"
          role="status"
          aria-label="Terrain updating"
          className="facet-chrome-subtle border-separator pointer-events-auto flex items-center gap-2 border-b px-3 py-1"
        >
          <Badge variant="secondary">Terrain updating</Badge>
          <span className="text-caption-1 text-label-secondary truncate">
            {terrainStatus.stage ?? "Rebuilding relief in the background"}
            {terrainStatus.percent !== null ? ` · ${Math.round(terrainStatus.percent)}%` : ""}
          </span>
        </FacetMaterial>
      )}
      {sketchTarget && !sheetOpen && (
        <FacetMaterial
          layer="chrome"
          role="status"
          aria-label={`Drawing ${sketchTarget.label}`}
          className="facet-chrome-subtle border-separator pointer-events-auto flex flex-wrap items-center gap-2 border-b px-3 py-1.5"
        >
          <Badge variant="secondary">Drawing</Badge>
          <span className="text-footnote text-label font-medium">{sketchTarget.label}</span>
          <span className="text-caption-1 text-label-secondary">
            Click on the map to place points ({sketchPoints.length} placed)
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="xs"
              disabled={sketchPoints.length === 0}
              onClick={() =>
                setSketch((prev) => prev && { ...prev, points: prev.points.slice(0, -1) })
              }
            >
              Undo point
            </Button>
            <Button
              variant="default"
              size="xs"
              disabled={sketchPoints.length < (sketchTarget.kind === "polygon" ? 3 : 2)}
              onClick={() => {
                setSheetTab(sketchTarget.tab);
                setSheetOpen(true);
              }}
            >
              Finish shape
            </Button>
            <Button variant="ghost" size="xs" onClick={clearSketch}>
              Cancel
            </Button>
          </div>
        </FacetMaterial>
      )}
    </>
  );

  const sheet =
    isWorldMode && sheetOpen ? (
      <WorldBuildingSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        initialTab={sheetTab}
        realm={realm}
        map={map}
        canEditCoastline={canEditCoastline}
        nations={nations}
        countries={countries}
        sketchPoints={sketchPoints}
        sketchTarget={sketchTarget}
        drafts={drafts}
        onDraftsChange={setDrafts}
        onStartSketch={startSketch}
        onResizeQuick={resizeQuick}
        onClearSketch={clearSketch}
        trace={trace}
        onTraceChange={setTrace}
        onFitTraceToView={fitTraceToView}
        onMapChanged={onMapChanged}
      />
    ) : null;

  return {
    openSheet,
    banner,
    sheet,
    isSketching: !!sketchTarget && !sheetOpen,
    clearSketch,
    startSketch,
    startQuickArea,
    recomputeDrainage,
  };
}
