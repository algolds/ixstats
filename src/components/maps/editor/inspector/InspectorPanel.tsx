"use client";

import dynamic from "next/dynamic";
import { api, type RouterInputs } from "~/trpc/react";
import { STORY_PIN_CATEGORY_IDS, oneOf, type FeatureType } from "~/hooks/map-editor/editor-types";
import { formKindForMode } from "~/lib/maps/editor/feature-fields";
import { resolveInspectorContext } from "~/lib/maps/editor/inspector-context";
import type { ToolSlotId, ToolVariant } from "~/lib/maps/editor/tool-slots";
import type { BuildingTab } from "../building/building-types";
import type { BuildingInspectorControllerProps } from "../building/EditorBuildingHost";
import type { TraceImageState } from "../hooks/useTraceImageOverlay";
import {
  FeatureInspector,
  type FeaturePropertyUpdates,
} from "../components/inspector/FeatureInspector";
import { useFeatureWikiLink } from "../hooks/useEditorOverlayServices";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import type { EditorFeature, MapEditorInstance } from "../types/editor-state";
import { BuildingInspector } from "./BuildingInspector";
import { CountryInspector } from "./CountryInspector";
import { EmptyInspector } from "./EmptyInspector";
import { MultiSelectionInspector } from "./MultiSelectionInspector";
import { HydrologyInspector } from "./HydrologyInspector";
import { NationInspector } from "./NationInspector";
import type { NationAction } from "../WorldContextItems";
import { PlacementInspector } from "./PlacementInspector";
import { RealmLabelInspector, type LabelFocus } from "./RealmLabelInspector";
import { RequestInspector } from "./RequestInspector";
import { ShapeToolInspector } from "./ShapeToolInspector";
import { WorldOverviewInspector } from "./WorldOverviewInspector";

/** What the inspector was asked to show besides the selection: a realm label, or a player request. */
export type InspectorFocus =
  | LabelFocus
  | { kind: "request"; id: string }
  /** A right-click's nation item: the nation inspector opens that control (`n` makes each ask new) */
  | { kind: "nation"; action: NationAction; n: number }
  /** "Generate rivers here": the generated hydrology preview around a point */
  | { kind: "hydrology"; center: [number, number]; n: number };

const TransportPropertyForm = dynamic(
  () => import("../properties/TransportPropertyForm").then((m) => m.TransportPropertyForm),
  { ssr: false }
);

type RouteStatus = "planned" | "under_construction" | "operational" | "abandoned";
type RouteUpdate = {
  mutateAsync: (input: RouterInputs["transport"]["updateRoute"]) => Promise<object>;
};

const str = (v: FeaturePropertyUpdates[string]) => (typeof v === "string" ? v : undefined);
const num = (v: FeaturePropertyUpdates[string]) => (typeof v === "number" ? v : undefined);
const bool = (v: FeaturePropertyUpdates[string]) => (typeof v === "boolean" ? v : undefined);

/** Saves one inspector edit through the editor's per-type edit functions (routes through their own mutation). */
async function applyFeatureUpdate(
  editor: MapEditorInstance,
  feat: EditorFeature,
  u: FeaturePropertyUpdates,
  updateRoute: RouteUpdate,
  countryId: string | null
) {
  const name = str(u.name);
  const edits: Partial<Record<FeatureType, () => Promise<void> | void>> = {
    city: () =>
      editor.submitEditCity({
        name,
        cityType: str(u.cityType),
        population: num(u.population),
        isNationalCapital: bool(u.isNationalCapital),
        isSubdivisionCapital: bool(u.isSubdivisionCapital),
      }),
    subdivision: () =>
      editor.submitEditSubdivision({
        name,
        type: str(u.type),
        level: num(u.level),
        capital: str(u.capital),
        population: num(u.population),
      }),
    poi: () =>
      editor.submitEditPOI({ name, category: str(u.category), description: str(u.description) }),
    storyPin: () =>
      editor.submitEditStoryPin({
        title: name,
        category: oneOf(STORY_PIN_CATEGORY_IDS, str(u.category)),
        content: str(u.description) ?? str(u.content),
        ixTimeYear: num(u.ixTimeYear),
      }),
    peak: () =>
      editor.submitEditPeak({ name, elevation: num(u.elevation) ?? num(u.elevationMeters) }),
    river: () => editor.submitEditRiver({ name }),
    lake: () => editor.submitEditLake({ name }),
  };
  if (feat.type !== "route") return edits[feat.type]?.();
  const stored = feat.properties?.countryId;
  const routeCountry = countryId ?? (typeof stored === "string" ? stored : undefined);
  if (!routeCountry) return;
  await updateRoute.mutateAsync({
    id: feat.id,
    countryId: routeCountry,
    name,
    routeType: str(u.routeType),
    status: str(u.status) as RouteStatus | undefined,
    isInternational: bool(u.isInternational),
  });
  editor.setSelectedFeature({
    ...feat,
    name: name ?? feat.name,
    properties: { ...feat.properties, ...u },
  });
}

/** Drops keys whose value is undefined, so a partial edit never clears what it did not touch. */
const defined = <T extends object>(patch: T) =>
  Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as Partial<T>;

function SelectedFeature({
  state,
  feature,
}: {
  state: MapEditorOverlayReturnState;
  feature: EditorFeature;
}) {
  const { editor, activeCountryId } = state;
  const utils = api.useUtils();
  const updateRoute = api.transport.updateRoute.useMutation({
    onSuccess: () => {
      void utils.transport.getCountryRoutes.invalidate();
      void utils.transport.getAllRoutesGeoJSON.invalidate();
    },
  });
  const linkWikiPage = useFeatureWikiLink(editor, activeCountryId);
  const onUpdate = async (updates: FeaturePropertyUpdates) => {
    if ("wikiPageTitle" in updates || "wikiSource" in updates) {
      const storedTitle = feature.properties?.wikiPageTitle;
      const title =
        "wikiPageTitle" in updates
          ? (str(updates.wikiPageTitle) ?? null)
          : typeof storedTitle === "string"
            ? storedTitle
            : null;
      await linkWikiPage(feature.id, feature.type, title, str(updates.wikiSource) ?? null);
      return;
    }
    await applyFeatureUpdate(editor, feature, defined(updates), updateRoute, activeCountryId);
  };
  return (
    <div className="p-3">
      <FeatureInspector
        feature={feature}
        onClose={() => {
          editor.setSelectedFeature(null);
          editor.setMode("view");
        }}
        onUpdateFeature={onUpdate}
        onUpdateCoordinates={(coords) =>
          editor.updatePointCoordinates(feature.type, feature.id, coords)
        }
        onDelete={() => void state.handleDeleteFeature(feature)}
        onSnapCoastline={
          feature.type === "city" ? () => void editor.snapCityToCoastline(feature.id) : undefined
        }
        onDuplicate={() => editor.duplicateFeature(feature)}
        onPromoteCapital={editor.promoteCapital}
        onReverseRoute={editor.reverseRoute}
        onEditRoute={state.handleEditRoute}
        onSplitCity={feature.type === "city" ? () => void editor.splitCity(feature.id) : undefined}
        onSnapBorder={
          feature.type === "city" ? () => void editor.snapCityToSubdivisionBorder() : undefined
        }
        onCopyCoords={
          feature.coordinates
            ? () =>
                void navigator.clipboard.writeText(
                  feature.coordinates!.map((c) => c.toFixed(5)).join(", ")
                )
            : undefined
        }
        onScatterCities={
          feature.type === "subdivision"
            ? (count, cityType, prefix) => void editor.scatterCities(count, cityType, prefix)
            : undefined
        }
        onTransformRegion={
          feature.type === "subdivision"
            ? (type, factor) =>
                void editor.applyGeometryTransformation(feature.id, { type, factor })
            : undefined
        }
        isPickingLocation={editor.isPickingLocation}
        onTogglePickLocation={() => editor.setIsPickingLocation(!editor.isPickingLocation)}
        isMutating={editor.isMutating}
      />
    </div>
  );
}

function RouteTool({ state }: { state: MapEditorOverlayReturnState }) {
  const { editor } = state;
  return (
    <TransportPropertyForm
      countryId={state.activeCountryId ?? undefined}
      onCancel={editor.resetForm}
      routeWaypoints={editor.routeWaypoints}
      finishRoute={editor.finishRoute}
      undoLastWaypoint={editor.undoLastWaypoint}
      clearRouteWaypoints={editor.clearRouteWaypoints}
      selectedRouteId={state.selectedRouteId}
      onSelectRouteId={state.setSelectedRouteId}
      onEditRoute={state.handleEditRoute}
      editingRouteId={editor.editingRouteId}
      editingRouteVertices={editor.editingRouteVertices}
      onRouteVerticesUpdate={editor.setEditingRouteVertices}
      onRouteEditCommit={editor.commitRouteEdit}
      onRouteEditCancel={editor.cancelRouteEdit}
    />
  );
}

interface InspectorPanelProps {
  state: MapEditorOverlayReturnState;
  /** A realm label being added or edited; shown until something else is selected */
  labelFocus: InspectorFocus | null;
  labelsRealm: string | null;
  /** Realm slug for reviewing pending player requests (includes Ixnay for site admins). */
  requestRealm?: string | null;
  canApproveRequests?: boolean;
  /** May rebuild the relief (`map_coastline`), which works out a missing drainage */
  canRecomputeDrainage?: boolean;
  onLabelFocus: (focus: InspectorFocus | null) => void;
  map: import("maplibre-gl").Map | null;
  mapCentre: () => [number, number] | null;
  enabled: (slot: ToolSlotId) => boolean;
  onPickTool: (slot: ToolSlotId, variant: ToolVariant) => void;
  onEditShape: () => void;
  onExitShape?: () => void;
  onFlyTo: (lng: number, lat: number) => void;
  onReverted?: () => void;
  /** Active world-building / trace inspector props when a world tool is armed. */
  buildingInspector?: BuildingInspectorControllerProps | null;
  /** Brush tool state shared with border-shaping layers. */
  brush?: { radius: number; targetId: string | null };
  onBrushChange?: (
    updater: (prev: { radius: number; targetId: string | null }) => {
      radius: number;
      targetId: string | null;
    }
  ) => void;
  /** World-level overview metadata & quick tool launcher when nothing is selected. */
  worldOverview?: {
    realmName: string;
    canEdit: boolean;
    canEditCoastline: boolean;
    trace: TraceImageState | null;
    onToggleTraceVisible: () => void;
    onActivateTool: (tool: BuildingTab) => void;
  };
}

/** The dynamic right sidebar: adapts to active tools, selections, focused items, or the world overview. */
export function InspectorPanel(props: InspectorPanelProps) {
  const { state } = props;
  const { editor } = state;
  const reqRealm = props.requestRealm ?? props.labelsRealm;
  const focus = props.labelFocus;
  const hasExplicitFocus = Boolean(
    (focus?.kind === "request" && reqRealm) ||
      focus?.kind === "hydrology" ||
      (focus && focus.kind !== "request" && focus.kind !== "nation" && props.labelsRealm)
  );
  const inBorderEdit = state.activeEditorMode === "border_edit" && Boolean(state.borderState.featureId);

  const kind = resolveInspectorContext({
    isWorldMode: state.isWorldMode,
    activeBuildingTool: props.buildingInspector?.activeTool ?? null,
    editorMode: editor.mode,
    inBorderEdit,
    hasExplicitFocus,
    multiSelectedCount: editor.selectedIds.size,
    hasSelectedFeature: Boolean(editor.selectedFeature),
    hasSelectedNation: Boolean(state.mapSelectedCountry),
  });

  if ((kind === "building" || kind === "trace") && props.buildingInspector) {
    return <BuildingInspector key={props.buildingInspector.activeTool} {...props.buildingInspector} />;
  }

  if (kind === "placement") {
    if (editor.mode === "add-route" || editor.mode === "edit-route") {
      return <RouteTool state={state} />;
    }
    const placing = formKindForMode(editor.mode);
    if (placing) return <PlacementInspector key={placing} editor={editor} kind={placing} />;
  }

  const nationInspectorNode =
    state.isWorldMode && state.mapSelectedCountry ? (
      <NationInspector
        key={state.mapSelectedCountry.featureId}
        intent={focus?.kind === "nation" ? focus.action : null}
        intentSeq={focus?.kind === "nation" ? focus.n : 0}
        onConsumeIntent={focus?.kind === "nation" ? () => props.onLabelFocus(null) : undefined}
        state={state}
        map={props.map ?? state.mapInstance}
        nation={state.mapSelectedCountry}
        onEditShape={props.onEditShape}
        onFlyTo={props.onFlyTo}
        requestRealm={reqRealm ?? null}
        canApproveRequests={!!props.canApproveRequests}
        onOpenRequest={(id) => props.onLabelFocus({ kind: "request", id })}
        onReverted={props.onReverted}
      />
    ) : null;

  if (kind === "shape-tool") {
    return (
      <ShapeToolInspector
        borderState={state.borderState}
        borderActions={state.borderActions}
        nationName={
          state.selectedCountryName || state.mapSelectedCountry?.displayName || "Selected nation"
        }
        brushRadius={props.brush?.radius ?? 20}
        onBrushRadius={(radius) => props.onBrushChange?.((prev) => ({ ...prev, radius }))}
        brushTargetId={props.brush?.targetId ?? null}
        onBrushTarget={(targetId) => props.onBrushChange?.((prev) => ({ ...prev, targetId }))}
        sharedEdgesLocked={!state.isWorldMode}
        onDone={props.onExitShape ?? state.handleExitBorderEdit}
        nationInspector={nationInspectorNode}
      />
    );
  }

  if (kind === "focus") {
    if (focus?.kind === "request" && reqRealm) {
      return (
        <RequestInspector
          realm={reqRealm}
          requestId={focus.id}
          map={props.map}
          canApprove={props.canApproveRequests}
          onDone={() => props.onLabelFocus(null)}
        />
      );
    }
    if (focus?.kind === "hydrology") {
      return (
        <HydrologyInspector
          key={focus.n}
          map={props.map}
          center={focus.center}
          canRecompute={!!props.canRecomputeDrainage}
          onDone={() => props.onLabelFocus(null)}
        />
      );
    }
    if (focus && focus.kind !== "request" && focus.kind !== "nation" && props.labelsRealm) {
      return (
        <RealmLabelInspector
          realm={props.labelsRealm}
          focus={focus}
          centre={props.mapCentre}
          onDone={props.onLabelFocus}
        />
      );
    }
  }

  if (kind === "multi-selection") {
    return (
      <MultiSelectionInspector
        editor={editor}
        onDeleteAll={() => void state.requestDeleteSelection()}
        onClear={editor.clearMultiSelect}
      />
    );
  }

  if (kind === "feature" && editor.selectedFeature) {
    return <SelectedFeature state={state} feature={editor.selectedFeature} />;
  }

  if (kind === "nation" && nationInspectorNode) {
    return nationInspectorNode;
  }

  if (kind === "country") {
    return <CountryInspector state={state} enabled={props.enabled} onPickTool={props.onPickTool} />;
  }

  if (kind === "world-overview" && props.worldOverview) {
    const features = state.featureList ?? [];
    const unclaimedCount = features.filter((f) => !f.countryId).length;
    return (
      <WorldOverviewInspector
        realmName={props.worldOverview.realmName}
        nationCount={features.length}
        unclaimedCount={unclaimedCount}
        canEdit={props.worldOverview.canEdit}
        canEditCoastline={props.worldOverview.canEditCoastline}
        trace={props.worldOverview.trace}
        onToggleTraceVisible={props.worldOverview.onToggleTraceVisible}
        onActivateTool={props.worldOverview.onActivateTool}
      />
    );
  }

  return (
    <EmptyInspector
      atRealm={state.isWorldMode && !state.activeCountryId}
      enabled={props.enabled}
      onPick={props.onPickTool}
    />
  );
}
