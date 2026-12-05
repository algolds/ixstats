"use client";

import { useState } from "react";
import {
  TOOL_SLOTS,
  borderModeFor,
  editorModeFor,
  slotEnabled,
  slotForEditorMode,
  variantDisabledReason,
  variantForBorderMode,
  variantForEditorMode,
  variantsFor,
  visibleSlotsFor,
  type BuildToolVariant,
  type SlotContext,
  type ToolSlotId,
  type ToolVariant,
} from "~/lib/maps/editor/tool-slots";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import { api } from "~/trpc/react";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { confirmEditorAction } from "../components/EditorConfirmDialog";
import { hasUnsavedShapeWork } from "~/lib/maps/editor/draft-guard";

const FIRST_VARIANTS = Object.fromEntries(
  TOOL_SLOTS.map((slot) => [slot.id, slot.variants[0]!.id])
) as Record<ToolSlotId, ToolVariant>;

/** Region shape variants: the region editor's own modes (merge is Combine regions in the inspector). */
const REGION_SHAPE_MODES: Partial<Record<ToolVariant, "edit-subdivision" | "split-subdivision">> = {
  reshape: "edit-subdivision",
  split: "split-subdivision",
};

function selectionKindOf(state: MapEditorOverlayReturnState): SlotContext["selectionKind"] {
  const feature = state.editor.selectedFeature;
  if (feature) return feature.type === "subdivision" ? "region" : "other";
  if (state.isWorldMode) return state.mapSelectedCountry ? "nation" : null;
  // The country editor: with nothing selected, the player's own nation
  return state.editor.countryGeo?.featureId ? "nation" : null;
}

/** Asks before an unsaved shape draft is thrown away; true when it is safe to go on. */
async function confirmDropDraft(state: MapEditorOverlayReturnState): Promise<boolean> {
  const work = {
    shapeDirty: state.activeEditorMode === "border_edit" && state.borderState.isDirty,
    reshapeDirty: state.vertexEditDirty,
  };
  if (!hasUnsavedShapeWork(work)) return true;
  return confirmEditorAction({
    title: "Discard the unsaved shape changes?",
    description: "Save them first to keep them.",
    confirmLabel: "Discard",
    destructive: true,
  });
}

/** The rail's active slot and variant, derived from the editor's modes, and what picking a slot or variant does. */
interface LabelPlacement {
  /** A realm map editor in the world editor, who may place realm labels */
  canLabel: boolean;
  /** A new realm label is being placed (the Place tool's Label variant) */
  placingLabel: boolean;
  onPlaceLabel: () => void;
}

export interface WorldBuildingRailBridge {
  /** True when the viewer can use World-level Build & Transform tools */
  canBuild: boolean;
  /** Granular `map_coastline` permission */
  canEditCoastline: boolean;
  /** Active world-building tool currently armed on the map/sidebar */
  activeTool: BuildToolVariant | "transform" | "water" | "trace" | null;
  /** Active water kind when `activeTool === "water"` */
  activeWaterKind: "river" | "lake" | "route" | null;
  onActivateBuild: (variant: BuildToolVariant) => void;
  onActivateTransform: () => void;
  onActivateRealmWater: (kind: "river" | "lake" | "route") => void;
  onDeactivate: () => void;
}

function activeWorldToolSlot(
  wb: WorldBuildingRailBridge | undefined
): { slot: ToolSlotId; variant: ToolVariant } | null {
  if (!wb?.activeTool || wb.activeTool === "trace") return null;
  if (wb.activeTool === "transform") return { slot: "shape", variant: "transform" };
  if (wb.activeTool === "water") return { slot: "water", variant: wb.activeWaterKind ?? "river" };
  return { slot: "build", variant: wb.activeTool };
}

export function useToolRail(
  state: MapEditorOverlayReturnState,
  isPhone: boolean,
  labels: LabelPlacement,
  worldBuilding?: WorldBuildingRailBridge
) {
  const { editor, borderState, borderActions } = state;
  const [lastVariant, setLastVariant] = useState(FIRST_VARIANTS);
  const inShape = state.activeEditorMode === "border_edit";
  // A draft copies the map's shapes and labels only: regions, places and nation water would save to the live map
  const { data: draft } = api.geoEditor.draftContext.useQuery({ realm: useMapRealm() }, { enabled: state.isWorldMode });
  const inDraft = !!draft;
  const selectedKind = selectionKindOf(state);
  const selectionKind = inDraft && selectedKind === "region" ? null : selectedKind;
  // World Mode mounts InteriorMapBridge directly on the shared world map, so interior tools
  // (regions, cities/POIs/peaks, rivers/lakes/routes, measure, lasso) work in both editors.
  const hasInteriorCanvas = true;
  const hasNation =
    !inDraft &&
    hasInteriorCanvas &&
    !state.toolsDisabled &&
    (!state.isWorldMode || Boolean(state.activeCountryId));
  const canBuild = Boolean(state.isWorldMode && worldBuilding?.canBuild);
  const canEditCoastline = worldBuilding?.canEditCoastline ?? true;
  const canRealmWater = canBuild;
  const ctx: SlotContext = {
    selectionKind,
    hasNation,
    canLabel: labels.canLabel,
    isPhone,
    isCountryEditor: !state.isWorldMode,
    hasInteriorCanvas,
    canBuild,
    canEditCoastline,
    canRealmWater,
  };

  const wbActive = activeWorldToolSlot(worldBuilding);
  const active: ToolSlotId | null = wbActive
    ? wbActive.slot
    : labels.placingLabel
      ? "place"
      : inShape
        ? "shape"
        : slotForEditorMode(editor.mode);
  const variant: ToolVariant | null = wbActive
    ? wbActive.variant
    : labels.placingLabel
      ? "label"
      : active
        ? ((inShape ? variantForBorderMode(borderState.mode) : variantForEditorMode(editor.mode)) ??
          lastVariant[active])
        : null;

  const startShape = (next: ToolVariant) => {
    worldBuilding?.onDeactivate();
    if (selectionKind === "region") {
      const mode = REGION_SHAPE_MODES[next];
      if (mode) editor.setMode(mode);
      return;
    }
    const borderMode = state.isWorldMode ? borderModeFor(next) : "vertex_edit";
    if (!borderMode) return;
    if (inShape) borderActions.setMode(borderMode);
    else state.enterBorderEdit(borderMode, state.isWorldMode ? undefined : editor.countryGeo?.featureId);
    // Players never move a neighbour's edge (their change becomes a request)
    if (!state.isWorldMode) borderActions.setMoveSharedEdges(false);
  };

  const pick = async (slot: ToolSlotId, chosen?: ToolVariant) => {
    if (!slotEnabled(slot, ctx)) return;
    const allowed = variantsFor(
      slot,
      selectionKind,
      hasNation,
      !state.isWorldMode,
      hasInteriorCanvas,
      canBuild
    );
    if (chosen && allowed.length > 0 && !allowed.some((v) => v.id === chosen)) return;
    const fallback =
      allowed.find((v) => !variantDisabledReason(v.id, ctx))?.id ?? allowed[0]?.id ?? lastVariant[slot];
    const next =
      chosen ??
      (allowed.some((v) => v.id === lastVariant[slot]) && !variantDisabledReason(lastVariant[slot], ctx)
        ? lastVariant[slot]
        : fallback);
    if (variantDisabledReason(next, ctx)) return;

    // World-building tools (Build slot, Shape -> Transform, or realm-level Water & routes)
    if (slot === "build" && worldBuilding) {
      if (!(await confirmDropDraft(state))) return;
      if (inShape) state.handleExitBorderEdit();
      editor.setSelectedFeature(null);
      editor.setMode("view");
      setLastVariant((prev) => ({ ...prev, build: next }));
      worldBuilding.onActivateBuild(next as BuildToolVariant);
      return;
    }
    if (slot === "shape" && next === "transform" && worldBuilding) {
      if (!(await confirmDropDraft(state))) return;
      if (inShape) state.handleExitBorderEdit();
      editor.setSelectedFeature(null);
      editor.setMode("view");
      setLastVariant((prev) => ({ ...prev, shape: "transform" }));
      worldBuilding.onActivateTransform();
      return;
    }
    if (slot === "water" && !hasNation && canRealmWater && worldBuilding) {
      if (!(await confirmDropDraft(state))) return;
      if (inShape) state.handleExitBorderEdit();
      editor.setSelectedFeature(null);
      editor.setMode("view");
      setLastVariant((prev) => ({ ...prev, water: next }));
      worldBuilding.onActivateRealmWater(next as "river" | "lake" | "route");
      return;
    }

    if (slot === "shape") {
      setLastVariant((prev) => ({ ...prev, [slot]: next }));
      return startShape(next);
    }
    const nextVariant = slot === "place" && !hasNation ? "label" : next;
    if (!(await confirmDropDraft(state))) return;
    worldBuilding?.onDeactivate();
    setLastVariant((prev) => ({ ...prev, [slot]: nextVariant }));
    if (inShape) state.handleExitBorderEdit();
    if (nextVariant === "label") {
      editor.setMode("view");
      if (labels.canLabel) labels.onPlaceLabel();
      return;
    }
    const mode = editorModeFor(slot, nextVariant);
    if (mode) editor.setMode(mode);
  };

  return {
    slots: visibleSlotsFor(!state.isWorldMode),
    active,
    variant,
    selectionKind,
    hasNation,
    enabled: (slot: ToolSlotId) => slotEnabled(slot, ctx),
    variantDisabled: (v: ToolVariant) => variantDisabledReason(v, ctx),
    disabledHint: (slot: ToolSlotId) => {
      if (isPhone && slot !== "select" && slot !== "place") return "Use a larger screen to edit shapes";
      if (slot === "build") return "Requires map editor access";
      if (!hasInteriorCanvas && (slot === "region" || slot === "water" || slot === "measure")) {
        return "Open the nation editor to edit regions, water, and measurements";
      }
      if (!hasInteriorCanvas && slot === "place" && !labels.canLabel) {
        return "Open the nation editor to place cities and points of interest";
      }
      if (inDraft && (slot === "region" || slot === "place")) {
        return "Regions and places are edited on the live map, not in a draft";
      }
      if (state.isWorldMode && state.isUnclaimed && (slot === "region" || slot === "place")) {
        return "Claim or link this shape to a nation first";
      }
      if (slot === "shape") return "Select a nation or region first";
      return slot === "region" || slot === "place" || slot === "water" ? "Select a nation first" : undefined;
    },
    selectSlot: (slot: ToolSlotId) => void pick(slot),
    pickTool: (slot: ToolSlotId, variant: ToolVariant) => void pick(slot, variant),
    /** The variant a slot shows: the one in use, else the last picked */
    variantOf: (slot: ToolSlotId) => {
      if (slot === active && variant) return variant;
      const allowed = variantsFor(
        slot,
        selectionKind,
        hasNation,
        !state.isWorldMode,
        hasInteriorCanvas,
        canBuild
      );
      if (allowed.some((v) => v.id === lastVariant[slot])) return lastVariant[slot];
      return allowed[0]?.id ?? lastVariant[slot];
    },
    variantsOf: (slot: ToolSlotId) =>
      variantsFor(
        slot,
        selectionKind,
        hasNation,
        !state.isWorldMode,
        hasInteriorCanvas,
        canBuild
      ),
  };
}
