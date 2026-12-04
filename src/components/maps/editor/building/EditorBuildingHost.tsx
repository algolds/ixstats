"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { Map as MapLibreMap } from "maplibre-gl";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { FacetMaterial } from "~/components/ui/facet";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { api } from "~/trpc/react";
import { useTraceImageOverlay, type TraceImageState } from "../hooks/useTraceImageOverlay";
import { useWorldSketchOverlay } from "../hooks/useWorldSketchOverlay";
import {
  INITIAL_BUILDING_DRAFTS,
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
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState<BuildingTab>("nation");
  const [trace, setTrace] = useState<TraceImageState | null>(null);
  const [sketchTarget, setSketchTarget] = useState<SketchRequest | null>(null);
  const [sketchPoints, setSketchPoints] = useState<Array<[number, number]>>([]);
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

  useTraceImageOverlay(map, trace);

  const addSketchPoint = useCallback((coord: [number, number]) => {
    setSketchPoints((prev) => [...prev, coord]);
  }, []);

  useWorldSketchOverlay(
    map,
    !!sketchTarget && !sheetOpen,
    sketchTarget?.kind ?? "polygon",
    sketchPoints,
    addSketchPoint
  );

  const openSheet = useCallback((tab: BuildingTab) => {
    setSheetTab(tab);
    setSheetOpen(true);
  }, []);

  const startSketch = useCallback((req: SketchRequest) => {
    setSketchTarget(req);
    setSketchPoints([]);
    setSheetOpen(false);
  }, []);

  const clearSketch = useCallback(() => {
    setSketchTarget(null);
    setSketchPoints([]);
  }, []);

  const fitTraceToView = useCallback((): [number, number, number, number] | null => {
    if (!map) return null;
    const b = map.getBounds();
    return [
      Math.round(b.getWest() * 100) / 100,
      Math.round(b.getSouth() * 100) / 100,
      Math.round(b.getEast() * 100) / 100,
      Math.round(b.getNorth() * 100) / 100,
    ];
  }, [map]);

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
              onClick={() => setSketchPoints((prev) => prev.slice(0, -1))}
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
        onClearSketch={clearSketch}
        trace={trace}
        onTraceChange={setTrace}
        onFitTraceToView={fitTraceToView}
        onMapChanged={onMapChanged}
      />
    ) : null;

  return { openSheet, banner, sheet, isSketching: !!sketchTarget && !sheetOpen, clearSketch };
}
