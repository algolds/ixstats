"use client";

import { useState } from "react";
import {
  TOOL_SLOTS,
  borderModeFor,
  editorModeFor,
  slotEnabled,
  slotForEditorMode,
  variantForBorderMode,
  variantForEditorMode,
  variantsFor,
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

export function useToolRail(state: MapEditorOverlayReturnState, isPhone: boolean, labels: LabelPlacement) {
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
  const ctx: SlotContext = {
    selectionKind,
    hasNation,
    canLabel: labels.canLabel,
    isPhone,
    isCountryEditor: !state.isWorldMode,
    hasInteriorCanvas,
  };

  const active: ToolSlotId | null = labels.placingLabel
    ? "place"
    : inShape
      ? "shape"
      : slotForEditorMode(editor.mode);
  const variant: ToolVariant | null = labels.placingLabel
    ? "label"
    : active
    ? ((inShape ? variantForBorderMode(borderState.mode) : variantForEditorMode(editor.mode)) ??
      lastVariant[active])
    : null;

  const startShape = (next: ToolVariant) => {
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
    const allowed = variantsFor(slot, selectionKind, hasNation, !state.isWorldMode, hasInteriorCanvas);
    if (chosen && allowed.length > 0 && !allowed.some((v) => v.id === chosen)) return;
    const fallback = allowed[0]?.id ?? lastVariant[slot];
    const next =
      chosen ?? (allowed.some((v) => v.id === lastVariant[slot]) ? lastVariant[slot] : fallback);
    if (slot === "shape") {
      setLastVariant((prev) => ({ ...prev, [slot]: next }));
      return startShape(next);
    }
    const nextVariant = slot === "place" && !hasNation ? "label" : next;
    if (!(await confirmDropDraft(state))) return;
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
    active,
    variant,
    selectionKind,
    hasNation,
    enabled: (slot: ToolSlotId) => slotEnabled(slot, ctx),
    disabledHint: (slot: ToolSlotId) => {
      if (isPhone && slot !== "select" && slot !== "place") return "Use a larger screen to edit shapes";
      if (!hasInteriorCanvas && (slot === "region" || slot === "water" || slot === "measure")) {
        return "Open the nation editor to edit regions, water, and measurements";
      }
      if (!hasInteriorCanvas && slot === "place" && !labels.canLabel) {
        return "Open the nation editor to place cities and points of interest";
      }
      if (inDraft && (slot === "region" || slot === "place" || slot === "water")) {
        return "Regions and places are edited on the live map, not in a draft";
      }
      if (state.isWorldMode && state.isUnclaimed && (slot === "region" || slot === "place" || slot === "water")) {
        return "Claim or link this shape to a nation first";
      }
      if (slot === "shape") return "Select a nation or region first";
      return slot === "region" || slot === "place" || slot === "water" ? "Select a nation first" : undefined;
    },
    selectSlot: (slot: ToolSlotId) => void pick(slot),
    pickTool: (slot: ToolSlotId, variant: ToolVariant) => void pick(slot, variant),
    /** The variant a slot shows: the one in use, else the last picked */
    variantOf: (slot: ToolSlotId) => (slot === active && variant) || lastVariant[slot],
    variantsOf: (slot: ToolSlotId) =>
      variantsFor(slot, selectionKind, hasNation, !state.isWorldMode, hasInteriorCanvas),
  };
}
