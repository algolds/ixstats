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
import { useDrawingEngine, type SketchPhase } from "../hooks/useDrawingEngine";
import { useSketchSnapping } from "./useSketchSnapping";
import { useEditorTransform } from "./useEditorTransform";
import {
  blobRing,
  centerOf,
  crossesSeam,
  formatReadout,
  minPoints,
  rotateScale,
  sketchStats,
  type Pt,
} from "~/lib/maps/editor/drawing/sketch";
import {
  INITIAL_BUILDING_DRAFTS,
  INITIAL_CONTINENT_DRAFT,
  INITIAL_TRANSFORM_DRAFT,
  QUICK_AREA_KM,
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

const NO_POINTS: Pt[] = [];
/** Undo steps kept per sketch. */
const UNDO_DEPTH = 100;

/** The shape on the map: drawn, then edited, then applied through its tab (`apply` runs the tab's action once). */
interface Sketch {
  target: SketchRequest;
  points: Pt[];
  phase: SketchPhase;
  past: Pt[][];
  apply: boolean;
}

/**
 * Manages Batch 3 state for `MapEditorOverlay`: trace image overlay, the drawing engine's sketch and its bar,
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
  const notify = useNotify();
  const planetKm = useRealmPlanetRadius(realm);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTab, setSheetTab] = useState<BuildingTab>("nation");
  const [trace, setTrace] = useState<TraceImageState | null>(null);
  const [sketch, setSketch] = useState<Sketch | null>(null);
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

  const setPoints = (points: Pt[]) =>
    setSketch(
      (prev) => prev && { ...prev, points, past: [...prev.past, prev.points].slice(-UNDO_DEPTH) }
    );
  const undo = () =>
    setSketch((prev) => {
      if (!prev || prev.past.length === 0) return prev;
      const points = prev.past.at(-1)!;
      return {
        ...prev,
        points,
        phase: points.length < minPoints(prev.target.kind) ? "drawing" : prev.phase,
        past: prev.past.slice(0, -1),
      };
    });
  const setPhase = (phase: SketchPhase) => setSketch((prev) => prev && { ...prev, phase });
  const clearSketch = () => setSketch(null);

  const openSheet = (tab: BuildingTab) => {
    setSheetTab(tab);
    setSheetOpen(true);
  };

  /** Options… opens the tool's tab; Apply also runs its action there (blocked when shape has a warning). */
  const openTarget = (apply: boolean) => {
    if (!sketchTarget) return;
    if (apply) {
      const enough = sketchPoints.length >= minPoints(sketchTarget.kind);
      const stats = sketchStats(sketchPoints, sketchTarget.kind, planetKm);
      const seamLine = sketchTarget.kind === "line" && crossesSeam(sketchPoints);
      if (!enough || stats.crossing || seamLine) return;
    }
    setSketch((prev) => prev && { ...prev, apply });
    openSheet(sketchTarget.tab);
  };

  const engineActive = !!sketchTarget && !sheetOpen;
  const snapping = useSketchSnapping({
    map,
    realm,
    target: sketchTarget,
    points: sketchPoints,
    editing: sketch?.phase === "editing",
    newContinent: (drafts.continent ?? INITIAL_CONTINENT_DRAFT).mode === "new-continent",
  });
  useDrawingEngine({
    map,
    active: engineActive,
    visible: !!sketchTarget,
    kind: sketchTarget?.kind ?? "polygon",
    phase: sketch?.phase ?? "drawing",
    points: sketchPoints,
    planetKm,
    onChange: setPoints,
    onFinish: () => setPhase("editing"),
    onStepBack: () => (sketch?.phase === "editing" ? setPhase("drawing") : clearSketch()),
    onApply: () => openTarget(true),
    onUndo: undo,
    snap: snapping.snap,
    trace: snapping.trace,
  });

  const transform = useEditorTransform({
    map,
    realm,
    canEditCoastline,
    sheetOpen,
    draft: drafts.transform ?? INITIAL_TRANSFORM_DRAFT,
    onDraftChange: (next) => setDrafts((d) => ({ ...d, transform: next })),
    onOpenOptions: () => openSheet("transform"),
    onCloseSheet: () => setSheetOpen(false),
    onClearSketch: clearSketch,
    onMapChanged,
  });

  const setContinentMode = (mode: ContinentPatchMode) =>
    setDrafts((d) => ({ ...d, continent: { ...(d.continent ?? INITIAL_CONTINENT_DRAFT), mode } }));

  /** Draws a shape on the map for a tab; a right-click passes the click as its first point */
  const startSketch = (req: SketchRequest, first?: Pt) => {
    transform.cancel();
    if (req.mode) setContinentMode(req.mode);
    if (req.waterKind) {
      const waterKind = req.waterKind;
      setDrafts((d) => ({ ...d, water: { ...d.water, kind: waterKind } }));
    }
    setSketch({
      target: req,
      points: first ? [first] : [],
      phase: "drawing",
      past: [],
      apply: false,
    });
    setSheetOpen(false);
  };

  /** An editable irregular area around a right-click, for the Continent creator */
  const startQuickArea = (center: Pt, mode: ContinentPatchMode) => {
    transform.cancel();
    setContinentMode(mode);
    const label = mode === "new-continent" ? "New continent area" : "Terrain area";
    const km = (QUICK_AREA_KM * planetKm) / EARTH_RADIUS_KM;
    setSketch({
      target: { tab: "continent", kind: "polygon", label, quick: { radiusKm: km, baseKm: km } },
      points: blobRing(center, km, planetKm),
      phase: "editing",
      past: [],
      apply: false,
    });
    setSheetOpen(false);
  };

  /** The size slider scales the area as it is now (edits kept) about its centre */
  const resizeQuick = (radiusKm: number) =>
    setSketch((prev) => {
      const quick = prev?.target.quick;
      if (!prev || !quick) return prev;
      const factor = radiusKm / quick.radiusKm;
      return {
        ...prev,
        target: { ...prev.target, quick: { ...quick, radiusKm } },
        points: rotateScale(prev.points, centerOf(prev.points), 0, factor),
        past: [...prev.past, prev.points].slice(-UNDO_DEPTH),
      };
    });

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
      {sketch && engineActive && (
        <SketchBar
          sketch={sketch}
          planetKm={planetKm}
          notice={snapping.notice}
          onUndo={undo}
          onFinish={() => setPhase("editing")}
          onOptions={() => openTarget(false)}
          onApply={() => openTarget(true)}
          onCancel={clearSketch}
        />
      )}
      {transform.bar}
    </>
  );

  const sheet =
    isWorldMode && sheetOpen ? (
      <WorldBuildingSheet
        open={sheetOpen}
        onOpenChange={(open) => {
          setSheetOpen(open);
          // Apply runs once: closing the sheet ends it
          if (!open) setSketch((prev) => prev && { ...prev, apply: false });
        }}
        initialTab={sheetTab}
        realm={realm}
        map={map}
        canEditCoastline={canEditCoastline}
        nations={nations}
        countries={countries}
        sketchPoints={sketchPoints}
        sketchTarget={sketchTarget}
        autoApply={sketch?.apply ?? false}
        drafts={drafts}
        onDraftsChange={setDrafts}
        onStartSketch={startSketch}
        onStartTransform={transform.start}
        onResizeQuick={resizeQuick}
        onClearSketch={clearSketch}
        trace={trace}
        onTraceChange={setTrace}
        onFitTraceToView={fitTraceToView}
        onMapChanged={() => {
          transform.cancel();
          onMapChanged();
        }}
      />
    ) : null;

  return {
    openSheet,
    banner,
    sheet,
    isSketching: engineActive || transform.active,
    startSketch,
    startQuickArea,
    startTransform: transform.start,
    recomputeDrainage,
  };
}

const HINTS: Record<SketchPhase, string> = {
  drawing:
    "Click or drag to draw. Points snap to coasts, borders and rivers (Alt places freely). Finish on the first point or with Enter.",
  editing:
    "Drag points, click a midpoint to add one, drag inside to move, use the box to scale or rotate.",
};

function SketchBar({
  sketch,
  planetKm,
  notice,
  onUndo,
  onFinish,
  onOptions,
  onApply,
  onCancel,
}: {
  sketch: Sketch;
  planetKm: number;
  /** A land warning that does not stop Apply */
  notice: string | null;
  onUndo: () => void;
  onFinish: () => void;
  onOptions: () => void;
  onApply: () => void;
  onCancel: () => void;
}) {
  const { target, points, phase } = sketch;
  const stats = sketchStats(points, target.kind, planetKm);
  const seamLine = target.kind === "line" && crossesSeam(points);
  const warning = stats.crossing
    ? "The shape crosses itself."
    : seamLine
      ? "A line cannot cross the 180° meridian."
      : null;
  const enough = points.length >= minPoints(target.kind);
  return (
    <FacetMaterial
      layer="chrome"
      role="status"
      aria-label={`${phase === "drawing" ? "Drawing" : "Editing"} ${target.label}`}
      className="facet-chrome-subtle border-separator pointer-events-auto flex flex-wrap items-center gap-2 border-b px-3 py-1.5"
    >
      <Badge variant="secondary">{phase === "drawing" ? "Drawing" : "Editing"}</Badge>
      <span className="text-footnote text-label font-medium">{target.label}</span>
      <span className="text-caption-1 text-label-secondary tabular-nums">
        {formatReadout(stats, target.kind) || HINTS[phase]}
      </span>
      {warning && (
        <span role="alert" className="text-caption-1 text-destructive">
          {warning}
        </span>
      )}
      {!warning && notice && <span className="text-caption-1 text-label-secondary">{notice}</span>}
      <div className="ml-auto flex items-center gap-1.5">
        <Button variant="ghost" size="xs" disabled={sketch.past.length === 0} onClick={onUndo}>
          Undo
        </Button>
        {phase === "drawing" ? (
          <Button variant="default" size="xs" disabled={!enough} onClick={onFinish}>
            Finish
          </Button>
        ) : (
          <>
            <Button variant="secondary" size="xs" onClick={onOptions}>
              Options…
            </Button>
            <Button variant="default" size="xs" disabled={!!warning || !enough} onClick={onApply}>
              Apply
            </Button>
          </>
        )}
        <Button variant="ghost" size="xs" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </FacetMaterial>
  );
}
