"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useMapEditor } from "~/hooks/useMapEditor";
import { useMapData } from "~/hooks/useMapData";
import { useMapLiveSync } from "~/hooks/useMapLiveSync";
import { useProvinceImporter } from "~/hooks/useProvinceImporter";
import { useBorderEditor } from "~/hooks/useBorderEditor";
import { useShallowStable } from "~/hooks/useShallowStable";
import { api } from "~/trpc/react";
import type { MapLayerData, SelectedCountry } from "~/components/maps/core/IxWorldMap";
import type { MapLayerType } from "~/lib/maps/map-config";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import type { EditorMapRef } from "~/components/maps/editor/EditorMap";
import type { EditorMode } from "~/hooks/map-editor/editor-types";
import { clearEditorDraft, useEditorDraft } from "./useEditorDraft";
import { useBorderDraftPrompt } from "./useBorderDraftPrompt";
import {
  useAutoSelectLinkedFeature,
  useAutoShowRouteLayer,
  useEditorMapInstance,
  useIsEditorAdmin,
  useUnsavedChanges,
  useEditorServerMutations,
  useEditRoute,
  useRequestDeleteSelection,
  useTransportRouteData,
  useWikiLinking,
} from "./useEditorOverlayServices";
import {
  useEditorToolState,
  useEditorSelectionState,
  useEditorGeoDataState,
  useEditorBorderOperations,
} from "./state";

interface UseMapEditorOverlayStateProps {
  countryId?: string;
  onExit: () => void;
  isWorldMode?: boolean;
  mapRef: React.RefObject<EditorMapRef | null>;
  /** Shared live MapLibre instance in World Mode when reusing the parent MapContainer. */
  sharedWorldMap?: import("maplibre-gl").Map | null;
  /** Already-loaded layers from parent MapContainer (avoids redundant GeoJSON + SSE on open). */
  parentMapLayers?: MapLayerData[];
  /** Shared parent MapContainer layer visibility (when reusing the live world map). */
  sharedVisibleLayers?: Set<MapLayerType>;
  onToggleSharedLayer?: (layer: MapLayerType) => void;
}

export function useMapEditorOverlayState({
  countryId,
  onExit,
  isWorldMode = false,
  mapRef,
  sharedWorldMap,
  parentMapLayers,
  sharedVisibleLayers,
  onToggleSharedLayer,
}: UseMapEditorOverlayStateProps) {
  const realm = useMapRealm();
  const reusesParent = isWorldMode && !!sharedWorldMap;
  // Real-time sync: parent MapContainer already runs useMapLiveSync when reusing its map
  useMapLiveSync(realm, { enabled: !reusesParent });

  const [activeCountryId, setActiveCountryId] = useState<string | null>(countryId || null);
  const [activeEditorMode, setActiveEditorMode] = useState<"view" | "border_edit">("view");
  const [mapSelectedCountry, setMapSelectedCountry] = useState<SelectedCountry | null>(null);

  const [borderState, borderActions] = useBorderEditor();
  const [mapInstance, setMapInstance] = useEditorMapInstance(mapRef);
  // Background layers (coastline, rivers, political) — feed snapping and coast/river trace.
  // Never fetch 4,068+ altitudes polygons as GeoJSON (rendered via vector tiles / DEM), and defer
  // tiled river/lake GeoJSON until border trace or editor map needs them.
  const needsTraceGeo = borderState.mode === "trace";
  const {
    mapLayers: fetchedMapLayers,
    toggleLayer: rawToggleEditorLayer,
    visibleLayers: editorVisibleLayers,
  } = useMapData(
    ["background", "rivers", "lakes", "political", "country_labels"],
    realm,
    { deferTiled: !needsTraceGeo && (reusesParent || !mapInstance) }
  );
  const editorMapLayers =
    reusesParent && !needsTraceGeo && parentMapLayers && parentMapLayers.length > 0
      ? parentMapLayers
      : fetchedMapLayers;
  const scopedCountryId = !isWorldMode || activeCountryId ? activeCountryId : undefined;
  const editor = useMapEditor(scopedCountryId || undefined, {
    skipLinkageGate: isWorldMode,
    worldMapLayers: editorMapLayers,
  });
  const importer = useProvinceImporter(scopedCountryId ?? "__none__");

  // An unsaved draft of the loaded border is offered back (restore or discard)
  useBorderDraftPrompt(borderState, borderActions, mapSelectedCountry?.displayName);

  const isLinked = !!editor.linkage?.isLinked;
  const linkageLoading = editor.linkageLoading;
  const hasGeometry = !!editor.countryGeo;
  // World editor is selection-first — tools are enabled for ANY selected shape (claimed or unclaimed).
  const toolsDisabled = isWorldMode ? !mapSelectedCountry : !isLinked || !hasGeometry;
  // True when a shape is selected but has no linked Country record
  const isUnclaimed = !!mapSelectedCountry && !mapSelectedCountry.countryId;

  // Sub-hooks for decomposed concerns
  const tools = useEditorToolState();

  const transportRouteData = useTransportRouteData(activeCountryId, isWorldMode);

  const selection = useEditorSelectionState({
    editor,
    mapRef,
    editorMap: sharedWorldMap,
    transportRouteData,
  });

  const geo = useEditorGeoDataState({
    isWorldMode,
    activeCountryId,
    setActiveCountryId,
    mapSelectedCountry,
    setMapSelectedCountry,
  });

  const borderOps = useEditorBorderOperations({
    borderActions,
    borderState,
    mapSelectedCountry,
    setActiveEditorMode,
    refetchValidation: geo.refetchValidation,
    applyDirectly: isWorldMode,
  });

  const [showExitConfirm, setShowExitConfirm] = useState(false);

  const isAdmin = useIsEditorAdmin();

  const { utils, generateTransport, recalculateGeo, simplifyAll } =
    useEditorServerMutations(editor);

  useAutoSelectLinkedFeature({
    isWorldMode,
    activeCountryId,
    mapSelectedCountry,
    featureList: geo.featureList,
    setMapSelectedCountry,
  });

  // Set by EditorMap while a region reshape has moves that are not saved yet.
  const [vertexEditDirty, setVertexEditDirty] = useState(false);

  const hasUnsavedChanges = useUnsavedChanges({
    borderState,
    importer,
    editor,
    vertexEditDirty,
  });

  // Unsaved placements/drawings survive a reload (offered back on next open).
  useEditorDraft(editor, activeCountryId, !!editor.countryGeo && !editor.featuresLoading);

  const handleRequestExit = useCallback(() => {
    if (hasUnsavedChanges) {
      setShowExitConfirm(true);
    } else {
      onExit();
    }
  }, [hasUnsavedChanges, onExit]);

  const prevCountryKeyRef = useRef<string | null>(null);
  const prevCountryIdRef = useRef<string | null>(activeCountryId);
  const { resetForm, clearMultiSelect, cancelRouteEdit } = editor;
  const { setSelectedRouteId } = selection;
  const handleMapSelect = useCallback(
    (country: SelectedCountry | null) => {
      const nextKey = country ? `${country.featureId}:${country.countryId ?? ""}` : null;
      const nextCountryId = country?.countryId ?? null;
      if (nextKey !== prevCountryKeyRef.current) {
        if (prevCountryIdRef.current && prevCountryIdRef.current !== nextCountryId) {
          clearEditorDraft(prevCountryIdRef.current);
        }
        prevCountryKeyRef.current = nextKey;
        prevCountryIdRef.current = nextCountryId;
        resetForm();
        clearMultiSelect();
        cancelRouteEdit();
        setSelectedRouteId(null);
        setVertexEditDirty(false);
      }
      setMapSelectedCountry(country);
      setActiveCountryId(nextCountryId);
    },
    [resetForm, clearMultiSelect, cancelRouteEdit, setSelectedRouteId]
  );

  const { handleLinkFeature, wikiScanner } = useWikiLinking(editor, activeCountryId);

  const { data: countryInfo } = api.countries.getByIdBasic.useQuery(
    { id: activeCountryId ?? "" },
    { enabled: !!activeCountryId, staleTime: 5 * 60_000 }
  );

  const effectiveVisibleLayers = sharedVisibleLayers ?? editorVisibleLayers;
  const toggleEditorLayer = useCallback(
    (layer: string) => {
      if (onToggleSharedLayer) {
        onToggleSharedLayer(layer as MapLayerType);
        return;
      }
      rawToggleEditorLayer(layer as Parameters<typeof rawToggleEditorLayer>[0]);
    },
    [onToggleSharedLayer, rawToggleEditorLayer]
  );
  const worldMapLayers = editorMapLayers;

  // Keep border editor trace mode in sync with the latest river/coast layer data
  const setTraceLayerSource = borderActions.setTraceLayerSource;
  useEffect(() => {
    setTraceLayerSource(
      worldMapLayers as Parameters<typeof borderActions.setTraceLayerSource>[0],
      effectiveVisibleLayers
    );
  }, [worldMapLayers, effectiveVisibleLayers, setTraceLayerSource]);

  const handleEditRoute = useEditRoute(transportRouteData, editor);

  useAutoShowRouteLayer(editor.mode, selection.selectedRouteId, tools.setLayerStates);

  const handleSubmit = useCallback(() => {
    const submitters: Partial<Record<EditorMode, () => void>> = {
      "add-city": editor.submitCity,
      "add-subdivision": editor.submitSubdivision,
      "add-poi": editor.submitPOI,
      "add-peak": editor.submitPeak,
      "add-river": editor.submitRiver,
      "add-lake": editor.submitLake,
      "edit-city": editor.submitEditCity,
      "edit-subdivision": editor.submitEditSubdivision,
      "edit-poi": () =>
        editor.selectedFeature?.type === "storyPin"
          ? editor.submitEditStoryPin()
          : editor.submitEditPOI(),
      "edit-peak": editor.submitEditPeak,
      "edit-river": editor.submitEditRiver,
      "edit-lake": editor.submitEditLake,
      "edit-route": editor.commitRouteEdit,
    };
    if (editor.mode === "view" && editor.selectedFeature?.type === "mapLabel") {
      void editor.submitEditMapLabel();
      return;
    }
    submitters[editor.mode]?.();
  }, [editor]);

  const requestDeleteSelection = useRequestDeleteSelection(editor, selection.handleDeleteFeature);

  return useShallowStable({
    ...geo,
    ...borderOps,
    ...tools,
    ...selection,
    isWorldMode,
    activeCountryId,
    setActiveCountryId,
    activeEditorMode,
    setActiveEditorMode,
    mapSelectedCountry,
    setMapSelectedCountry,
    borderState,
    borderActions,
    editor,
    importer,
    isLinked,
    linkageLoading,
    hasGeometry,
    toolsDisabled,
    isUnclaimed,
    createCountryFromShapePending: geo.createCountryFromShapeMutation.isPending,
    isAdmin,
    generateTransport,
    recalculateGeo,
    utils,
    showExitConfirm,
    setShowExitConfirm,
    hasUnsavedChanges,
    handleRequestExit,
    selectedCountryName:
      countryInfo?.name ||
      editor.countryGeo?.country?.name ||
      editor.countryGeo?.displayName ||
      geo.selectedCountryName,
    handleMapSelect,
    simplifyAll,
    handleLinkFeature,
    wikiScanner,
    countryInfo,
    mapInstance,
    setMapInstance,
    worldMapLayers,
    editorVisibleLayers: effectiveVisibleLayers,
    toggleEditorLayer,
    transportRouteData,
    requestDeleteSelection,
    vertexEditDirty,
    setVertexEditDirty,
    handleEditRoute,
    handleSubmit,
  });
}

export type MapEditorOverlayReturnState = ReturnType<typeof useMapEditorOverlayState>;
