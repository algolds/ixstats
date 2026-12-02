"use client";

/**
 * useMapEditor - State management orchestrator hook for the MyCountry map editor.
 * Decomposed into modular sub-hooks under src/hooks/map-editor/ (Plan 175).
 *
 * Every server write is logged to the realm's map change log on the server, which
 * is the undo timeline (compound writes join one group via `asChangeGroup`).
 */

import { useState, useRef } from "react";
import { useMapEditorSync } from "./map-editor/useMapEditorSync";
import { useMapEditorSelection } from "./map-editor/useMapEditorSelection";
import { useMapEditorTransforms } from "./map-editor/useMapEditorTransforms";
import { useMapEditorBulkOps } from "./map-editor/useMapEditorBulkOps";
import { useMapEditorRoutes } from "./map-editor/useMapEditorRoutes";
import { useMapFeatureMutations } from "./map-editor/useMapFeatureMutations";
import { useEditorActionWriter } from "./map-editor/useEditorActionWriter";
import { mapFeatureToEditState } from "./map-editor/feature-form-mapper";
import { isPolygonal } from "./map-editor/editor-geo-ops";

export * from "./map-editor/editor-types";
import { buildDuplicateInput } from "./map-editor/editor-types";
import type {
  EditorAction,
  EditorMode,
  FeatureType,
  EditorFeature,
  HistoryData,
  CityFormData,
  SubdivisionFormData,
  POIFormData,
  StoryPinFormData,
  MapLabelFormData,
  PeakFormData,
  NamedRiverFormData,
  NamedLakeFormData,
} from "./map-editor/editor-types";

import {
  DEFAULT_CITY,
  DEFAULT_SUBDIVISION,
  DEFAULT_POI,
  DEFAULT_STORY_PIN,
  DEFAULT_MAP_LABEL,
  DEFAULT_PEAK,
  DEFAULT_RIVER,
  DEFAULT_LAKE,
} from "./map-editor/map-editor-defaults";

interface UseMapEditorOptions {
  skipLinkageGate?: boolean;
  worldMapLayers?: import("~/components/maps/core/IxWorldMap").MapLayerData[];
}

/** In-progress work that has not reached the server yet (see useEditorDraft). */
export interface EditorDraft {
  mode: EditorMode;
  pendingCoordinates: [number, number] | null;
  pendingGeometry: object | null;
  routeWaypoints: [number, number][];
  riverPath: [number, number][];
  routeType: string;
  cityForm?: CityFormData;
  subdivisionForm?: SubdivisionFormData;
  poiForm?: POIFormData;
  peakForm?: PeakFormData;
  riverForm?: NamedRiverFormData;
  lakeForm?: NamedLakeFormData;
  savedAt: number;
}

function errMsg(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

/** Awaits an editor write; a failure goes to `onError` (the message it shows, any refetch) instead of being thrown. */
async function attemptWrite(
  write: () => Promise<void>,
  onError: (e: unknown) => void
): Promise<void> {
  try {
    await write();
  } catch (e) {
    onError(e);
  }
}

type DraftSource = Omit<
  EditorDraft,
  "savedAt" | "cityForm" | "subdivisionForm" | "poiForm" | "peakForm" | "riverForm" | "lakeForm"
> & {
  cityForm: CityFormData;
  subdivisionForm: SubdivisionFormData;
  poiForm: POIFormData;
  peakForm: PeakFormData;
  riverForm: NamedRiverFormData;
  lakeForm: NamedLakeFormData;
};

/** The in-progress placement or drawing worth keeping, stamped with when it was taken; null when there is none. */
function buildDraft(source: DraftSource): EditorDraft | null {
  const { mode, pendingCoordinates, pendingGeometry, routeWaypoints, riverPath } = source;
  if (!mode.startsWith("add-")) return null;
  const hasWork =
    !!pendingCoordinates || !!pendingGeometry || routeWaypoints.length > 0 || riverPath.length > 0;
  if (!hasWork) return null;
  return {
    mode,
    pendingCoordinates,
    pendingGeometry,
    routeWaypoints,
    riverPath,
    routeType: source.routeType,
    cityForm: mode === "add-city" ? source.cityForm : undefined,
    subdivisionForm: mode === "add-subdivision" ? source.subdivisionForm : undefined,
    poiForm: mode === "add-poi" ? source.poiForm : undefined,
    peakForm: mode === "add-peak" ? source.peakForm : undefined,
    riverForm: mode === "add-river" ? source.riverForm : undefined,
    lakeForm: mode === "add-lake" ? source.lakeForm : undefined,
    savedAt: Date.now(),
  };
}

export function useMapEditor(countryId: string | undefined, options?: UseMapEditorOptions) {
  // Core Editor Mode & Selection
  const [mode, setModeState] = useState<EditorMode>("view");
  const [selectedFeature, setSelectedFeature] = useState<EditorFeature | null>(null);
  const [pendingCoordinates, setPendingCoordinates] = useState<[number, number] | null>(null);
  const [pendingGeometry, setPendingGeometry] = useState<object | null>(null);
  const [isPickingLocation, setIsPickingLocation] = useState(false);

  // Forms
  const [cityForm, setCityForm] = useState<CityFormData>(DEFAULT_CITY);
  const [subdivisionForm, setSubdivisionForm] = useState<SubdivisionFormData>(DEFAULT_SUBDIVISION);
  const [poiForm, setPOIForm] = useState<POIFormData>(DEFAULT_POI);
  const [storyPinForm, setStoryPinForm] = useState<StoryPinFormData>(DEFAULT_STORY_PIN);
  const [mapLabelForm, setMapLabelForm] = useState<MapLabelFormData>(DEFAULT_MAP_LABEL);
  const [peakForm, setPeakForm] = useState<PeakFormData>(DEFAULT_PEAK);
  const [riverForm, setRiverForm] = useState<NamedRiverFormData>(DEFAULT_RIVER);
  const [lakeForm, setLakeForm] = useState<NamedLakeFormData>(DEFAULT_LAKE);

  // Route / river / split-line drawing
  const [riverPath, setRiverPath] = useState<[number, number][]>([]);
  const [splitLine, setSplitLine] = useState<[number, number][]>([]);
  const [draggingVertexIndex, setDraggingVertexIndex] = useState<number | null>(null);
  const [snapTarget, setSnapTarget] = useState<[number, number] | null>(null);
  const [isSnapEnabled, setIsSnapEnabled] = useState(true);

  // Gaps & Negative Space
  const [showGaps, setShowGaps] = useState(false);

  const [mutationError, setMutationError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [validationErrors] = useState<Record<string, string>>({});

  /**
   * Mode switch that also clears the per-mode scratch state (river/split lines). The ref is the mode as of the last
   * switch: setMode is the only writer of the mode, so it moves the ref with the state and handlers read it at once.
   */
  const modeRef = useRef(mode);
  const setMode = (next: EditorMode | ((prev: EditorMode) => EditorMode)) => {
    const prev = modeRef.current;
    const resolved = typeof next === "function" ? next(prev) : next;
    if (resolved !== prev) {
      if (prev === "split-subdivision") setSplitLine([]);
      if (prev === "add-river") setRiverPath([]);
    }
    modeRef.current = resolved;
    setModeState(resolved);
  };

  // Sub-Hooks
  const sync = useMapEditorSync({
    countryId,
    skipLinkageGate: options?.skipLinkageGate,
  });

  const {
    countryGeo,
    geometryLoading,
    linkage,
    linkageLoading,
    features,
    featuresLoading,
    allFeatures,
    refetchFeatures,
    debouncedRefetch,
    invalidateAllMapData,
  } = sync;

  const selection = useMapEditorSelection({
    allFeatures,
    countryId,
    onRefresh: refetchFeatures,
  });

  const {
    selectedIds,
    setSelectedIds,
    toggleSelectId,
    clearMultiSelect,
    rulerPoints,
    setRulerPoints,
    addRulerPoint,
    clearRuler,
    lassoTool,
    setLassoTool,
    lassoGeometry,
    setLassoGeometry,
    applyLassoSelection,
    applyRectSelection,
    guides,
    setGuides,
  } = selection;

  const selectAll = (predicate?: (f: EditorFeature) => boolean) => {
    setSelectedIds(
      new Set(
        allFeatures.filter((f) => f.type !== "gap" && (!predicate || predicate(f))).map((f) => f.id)
      )
    );
  };

  const transforms = useMapEditorTransforms({
    countryId,
    allFeatures,
    selectedIds,
    clearMultiSelect,
    invalidateAllMapData,
    debouncedRefetch,
    setMutationError,
    setLastSavedAt,
  });

  // Reset & Start Editing
  const resetForm = () => {
    setCityForm(DEFAULT_CITY);
    setSubdivisionForm(DEFAULT_SUBDIVISION);
    setPOIForm(DEFAULT_POI);
    setStoryPinForm(DEFAULT_STORY_PIN);
    setMapLabelForm(DEFAULT_MAP_LABEL);
    setPeakForm(DEFAULT_PEAK);
    setRiverForm(DEFAULT_RIVER);
    setLakeForm(DEFAULT_LAKE);
    setPendingCoordinates(null);
    setPendingGeometry(null);
    setSelectedFeature(null);
    setMutationError(null);
    setRiverPath([]);
    setSplitLine([]);
  };

  // Mutations Sub-Hook
  const mutations = useMapFeatureMutations({
    countryId,
    selectedFeature,
    pendingCoordinates,
    pendingGeometry,
    cityForm,
    subdivisionForm,
    poiForm,
    storyPinForm,
    mapLabelForm,
    peakForm,
    riverForm,
    lakeForm,
    resetForm,
    setMode,
    invalidateAllMapData,
    debouncedRefetch,
    setLastSavedAt,
    setMutationError,
  });

  const writer = useEditorActionWriter({ countryId });

  const afterWrite = () => {
    invalidateAllMapData();
    setLastSavedAt(new Date());
    setMutationError(null);
  };

  /** Applies an action against the server, which logs it for History and Undo. */
  const commitAction = async (action: EditorAction) => {
    await writer.applyAction(action);
    afterWrite();
  };

  const routes = useMapEditorRoutes({
    countryId,
    allFeatures,
    selectedFeature,
    setMode,
    afterWrite,
    setMutationError,
    commitAction,
  });
  const {
    routeWaypoints,
    setRouteWaypoints,
    routeType,
    setRouteType,
    editingRouteId,
    setEditingRouteId,
    editingRouteVertices,
    setEditingRouteVertices,
  } = routes;

  // Point moves (drag, nudge, typed coordinates, snap tools)
  const updatePointCoordinates = async (
    type?: FeatureType,
    id?: string,
    coords?: [number, number]
  ) => {
    if (!countryId || !type || !id || !coords || type === "gap") return;
    await attemptWrite(
      () =>
        commitAction({
          featureType: type,
          featureId: id,
          newData: { coordinates: coords },
        }),
      (e) => {
        setMutationError(errMsg(e, "Failed to update coordinates"));
        invalidateAllMapData();
      }
    );
  };

  /**
   * Saves a reshaped region. `cascaded` carries neighbours whose shared vertices
   * moved with it (topology cascade); they are written in the same request and
   * undone together.
   */
  const updateSubdivisionGeometry = async (
    subdivisionId?: string,
    geom?: object,
    cascaded?: Array<{ id: string; geometry: object }>
  ) => {
    if (!countryId || !subdivisionId || !geom) return;
    await attemptWrite(
      () =>
        commitAction({
          featureType: "subdivision",
          featureId: subdivisionId,
          newData: { geometry: geom },
          cascadedUpdates: (cascaded ?? []).map((c) => ({
            featureId: c.id,
            newData: { geometry: c.geometry },
          })),
        }),
      (e) => {
        setMutationError(errMsg(e, "Failed to save region shape"));
        invalidateAllMapData();
      }
    );
  };

  const duplicateFeature = async (featureToDup?: EditorFeature) => {
    const target = featureToDup || selectedFeature;
    if (!target || !countryId || target.type === "gap") return;
    await attemptWrite(
      async () => {
        let data: HistoryData = buildDuplicateInput(target);
        if (target.type === "route") {
          const g = target.geometry as
            { type?: string; coordinates?: [number, number][] } | undefined;
          data = {
            name: `${target.name} (copy)`,
            routeType: (target.properties.routeType as string) ?? "road",
            geometry:
              g?.type === "LineString" && g.coordinates
                ? {
                    type: "LineString",
                    coordinates: g.coordinates.map(([x, y]) => [x + 0.05, y + 0.05]),
                  }
                : target.geometry,
          };
        }
        await writer.recreateFeature(target.type, data);
        afterWrite();
      },
      (e) => setMutationError(errMsg(e, "Failed to duplicate feature"))
    );
  };

  const bulk = useMapEditorBulkOps({
    countryId,
    features,
    countryGeo,
    allFeatures,
    selectedIds,
    selectedFeature,
    showGaps,
    setShowGaps,
    writer,
    afterWrite,
    setMutationError,
    resetForm,
    clearMultiSelect,
    updatePointCoordinates,
    worldMapLayers: options?.worldMapLayers,
  });
  const { isBulkBusy } = bulk;

  const {
    isMutating: isFormMutating,
    submitCity,
    submitEditCity,
    submitSubdivision,
    submitEditSubdivision,
    submitPOI,
    submitEditPOI,
    submitStoryPin,
    submitEditStoryPin,
    submitMapLabel,
    submitEditMapLabel,
    submitPeak,
    submitEditPeak,
    submitRiver,
    submitEditRiver,
    submitLake,
    submitEditLake,
    deleteFeature,
  } = mutations;

  const isMutating = isFormMutating || isBulkBusy || routes.isRouteMutating;

  const startEditing = (feature: EditorFeature) => {
    setSelectedFeature(feature);
    const state = mapFeatureToEditState(feature);
    if (state.cityForm) setCityForm(state.cityForm);
    if (state.subdivisionForm) setSubdivisionForm(state.subdivisionForm);
    if (state.poiForm) setPOIForm(state.poiForm);
    if (state.peakForm) setPeakForm(state.peakForm);
    if (state.riverForm) setRiverForm(state.riverForm);
    if (state.lakeForm) setLakeForm(state.lakeForm);
    if (state.editingRouteId) setEditingRouteId(state.editingRouteId);
    setMode(state.mode);
  };

  // Map Events & Drawing
  const handleMapClick = (coords: [number, number]) => {
    if (mode === "split-subdivision") {
      setSplitLine((prev) => [...prev, coords]);
      return;
    }
    if (mode === "add-route") {
      setRouteWaypoints((prev) => [...prev, coords]);
      return;
    }
    if (mode === "add-river") {
      setRiverPath((prev) => {
        const next = [...prev, coords];
        setPendingGeometry(next.length >= 2 ? { type: "LineString", coordinates: next } : null);
        return next;
      });
      return;
    }
    if (mode.startsWith("add-")) {
      setPendingCoordinates(coords);
    }
  };

  const undoLastRiverPoint = () => {
    setRiverPath((prev) => {
      const next = prev.slice(0, -1);
      setPendingGeometry(next.length >= 2 ? { type: "LineString", coordinates: next } : null);
      return next;
    });
  };

  const undoLastSplitPoint = () => {
    setSplitLine((prev) => prev.slice(0, -1));
  };

  const handleDrawComplete = (geometry: object) => {
    setPendingGeometry(geometry);
  };

  const promoteCapital = async (cityId?: string) => {
    const targetId = cityId || (selectedFeature?.type === "city" ? selectedFeature.id : null);
    if (!countryId || !targetId) return;
    const target = allFeatures.find((f) => f.id === targetId && f.type === "city");
    if (!target) return;
    try {
      await commitAction({
        featureType: "city",
        featureId: targetId,
        newData: { isNationalCapital: true },
      });
    } catch (e) {
      setMutationError(errMsg(e, "Failed to set capital"));
    }
  };

  const createSubdivisionFromGap = async (geometry?: object | null) => {
    if (!geometry || !isPolygonal(geometry)) return;
    resetForm();
    setMode("add-subdivision");
    setPendingGeometry(geometry);
  };

  // Split-region tool
  const executeSplitSubdivision = async (
    subdivisionId: string,
    lineCoords?: [number, number][]
  ) => {
    const line = lineCoords && lineCoords.length >= 2 ? lineCoords : splitLine;
    const ok = await transforms.executeSplitSubdivision(subdivisionId, line);
    if (ok) {
      setSplitLine([]);
      setSelectedFeature(null);
      setMode("view");
    }
  };

  const noopShowEmptyRegions = (v: boolean) => setShowGaps(v);

  // Draft (in-progress, unsaved placement/drawing)
  const draft = buildDraft({
    mode,
    pendingCoordinates,
    pendingGeometry,
    routeWaypoints,
    riverPath,
    routeType,
    cityForm,
    subdivisionForm,
    poiForm,
    peakForm,
    riverForm,
    lakeForm,
  });

  const restoreDraft = (d: EditorDraft) => {
    resetForm();
    setMode(d.mode);
    setPendingCoordinates(d.pendingCoordinates);
    setPendingGeometry(d.pendingGeometry);
    setRouteWaypoints(d.routeWaypoints ?? []);
    setRiverPath(d.riverPath ?? []);
    if (d.routeType) setRouteType(d.routeType);
    if (d.cityForm) setCityForm(d.cityForm);
    if (d.subdivisionForm) setSubdivisionForm(d.subdivisionForm);
    if (d.poiForm) setPOIForm(d.poiForm);
    if (d.peakForm) setPeakForm(d.peakForm);
    if (d.riverForm) setRiverForm(d.riverForm);
    if (d.lakeForm) setLakeForm(d.lakeForm);
  };

  return {
    mode,
    setMode,
    selectedFeature,
    setSelectedFeature,
    pendingCoordinates,
    pendingGeometry,
    isPickingLocation,
    setIsPickingLocation,
    cityForm,
    setCityForm,
    subdivisionForm,
    setSubdivisionForm,
    poiForm,
    setPOIForm,
    storyPinForm,
    setStoryPinForm,
    mapLabelForm,
    setMapLabelForm,
    peakForm,
    setPeakForm,
    riverForm,
    setRiverForm,
    lakeForm,
    setLakeForm,
    features,
    allFeatures,
    countryGeo,
    geometryLoading,
    linkage,
    linkageLoading,
    featuresLoading,
    pendingPointInfo: null,
    isPendingPointInfoLoading: false,
    handleMapClick,
    handleDrawComplete,
    submitCity,
    submitSubdivision,
    submitPOI,
    submitPeak,
    submitRiver,
    submitLake,
    handleDeleteFeature: deleteFeature,
    resetForm,
    startEditing,
    submitEditCity,
    submitEditSubdivision,
    submitEditPOI,
    submitEditPeak,
    submitEditRiver,
    submitEditLake,
    submitStoryPin,
    submitMapLabel,
    submitEditStoryPin,
    submitEditMapLabel,
    updateSubdivisionGeometry,
    updatePointCoordinates,
    isMutating,
    mutationError,
    setMutationError,
    lastSavedAt,
    validationErrors,
    refetchFeatures,
    routeWaypoints,
    setRouteWaypoints,
    riverPath,
    undoLastRiverPoint,
    splitLine,
    undoLastSplitPoint,
    routeType,
    setRouteType,
    editingRouteId,
    editingRouteVertices,
    setEditingRouteVertices,
    draggingVertexIndex,
    setDraggingVertexIndex,
    snapTarget,
    setSnapTarget,
    isSnapEnabled,
    setIsSnapEnabled,
    finishRoute: routes.finishRoute,
    undoLastWaypoint: routes.undoLastWaypoint,
    clearRouteWaypoints: routes.clearRouteWaypoints,
    startRouteEdit: routes.startRouteEdit,
    commitRouteEdit: routes.commitRouteEdit,
    cancelRouteEdit: routes.cancelRouteEdit,
    addRouteWaypointWithSnap: routes.addRouteWaypointWithSnap,
    selectedIds,
    setSelectedIds,
    toggleSelectId,
    clearMultiSelect,
    selectAll,
    bulkDeleteSelected: bulk.bulkDeleteSelected,
    bulkEditSelected: bulk.bulkEditSelected,
    duplicateFeature,
    showGaps,
    setShowGaps,
    gapFeatures: bulk.gapFeatures,
    recalculateGaps: bulk.recalculateGaps,
    createSubdivisionFromGap,
    scatterCities: bulk.scatterCities,
    snapCityToSubdivisionBorder: bulk.snapCityToSubdivisionBorder,
    snapCityToCoastline: bulk.snapCityToCoastline,
    mergeSelectedCities: transforms.mergeSelectedCities,
    splitCity: transforms.splitCity,
    scaleSelectedCitiesPopulation: transforms.scaleSelectedCitiesPopulation,
    rotateSelectedCities: transforms.rotateSelectedCities,
    emptyRegionsFeatures: bulk.emptyRegionsFeatures,
    showEmptyRegions: showGaps,
    setShowEmptyRegions: noopShowEmptyRegions,
    createCentroidCities: bulk.createCentroidCities,
    executeSplitSubdivision,
    mergeSelectedSubdivisions: transforms.mergeSelectedSubdivisions,
    pathfinderOperation: transforms.pathfinderOperation,
    applyGeometryTransformation: transforms.applyGeometryTransformation,
    rulerPoints,
    setRulerPoints,
    lassoGeometry,
    setLassoTool,
    lassoTool,
    setLassoGeometry,
    addRulerPoint,
    clearRuler,
    applyLassoSelection,
    applyRectSelection,
    guides,
    setGuides,
    reverseRoute: routes.reverseRoute,
    promoteCapital,
    importGeoJSON: bulk.importGeoJSON,
    draft,
    restoreDraft,
  };
}
