/**
 * Pure priority resolver for the World Editor's dynamic right sidebar (`InspectorPanel`).
 * Determines which contextual panel should render based on active tool, trace focus, placement,
 * shape editing, explicit focus, selection, or empty realm canvas.
 */

import type { EditorMode } from "~/hooks/map-editor/editor-types";
import type { BuildingTab } from "~/components/maps/editor/building/building-types";
import { formKindForMode } from "./feature-fields";

export type InspectorContextKind =
  | "building"
  | "trace"
  | "placement"
  | "shape-tool"
  | "focus"
  | "multi-selection"
  | "feature"
  | "nation"
  | "country"
  | "world-overview"
  | "empty";

export interface InspectorContextInput {
  isWorldMode: boolean;
  /** Active world-building tool (from Build rail, Transform, Realm Water, or Trace Image). */
  activeBuildingTool: BuildingTab | null;
  /** Active interior editor mode (add-city, add-route, edit-route, view, etc.). */
  editorMode: EditorMode;
  /** True when border shaping (`border_edit`) is active on a nation outline. */
  inBorderEdit: boolean;
  /** True when a non-nation explicit focus (request, hydrology, or realm label) is active. */
  hasExplicitFocus: boolean;
  /** Number of multi-selected interior features. */
  multiSelectedCount: number;
  /** True when a single interior feature is selected. */
  hasSelectedFeature: boolean;
  /** True when a nation is selected on the World Mode map. */
  hasSelectedNation: boolean;
}

/**
 * Resolves the highest-priority context for the docked right sidebar:
 * 1. Active world-building tool (`nation` / `continent` / `coastline` / `terrain` / `transform` / `water`)
 * 2. Trace image focus (`trace`)
 * 3. Interior placement (`add-*` / `edit-route`)
 * 4. Active nation shape tool (`border_edit`)
 * 5. Explicit focus (request / hydrology / realm label)
 * 6. Multi-selection (>1 interior features)
 * 7. Selected interior feature
 * 8. Selected nation (World Mode)
 * 9. Country inspector (Country Editor)
 * 10. World overview (World Mode, nothing selected)
 * 11. Empty fallback
 */
export function resolveInspectorContext(input: InspectorContextInput): InspectorContextKind {
  if (input.isWorldMode && input.activeBuildingTool) {
    return input.activeBuildingTool === "trace" ? "trace" : "building";
  }
  if (
    input.editorMode === "add-route" ||
    input.editorMode === "edit-route" ||
    Boolean(formKindForMode(input.editorMode))
  ) {
    return "placement";
  }
  if (input.inBorderEdit) {
    return "shape-tool";
  }
  if (input.hasExplicitFocus) {
    return "focus";
  }
  if (input.multiSelectedCount > 1) {
    return "multi-selection";
  }
  if (input.hasSelectedFeature) {
    return "feature";
  }
  if (input.isWorldMode && input.hasSelectedNation) {
    return "nation";
  }
  if (!input.isWorldMode) {
    return "country";
  }
  return "world-overview";
}
