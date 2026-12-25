"use client";

import { useEffect, useState } from "react";
import { SidebarCollapse } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { SegmentedControl } from "~/components/ui/segmented-control";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";
import { HistoryList } from "./HistoryList";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import { LayersSection } from "./LayersSection";
import { NationOutline } from "./NationOutline";
import { RealmOutline } from "./RealmOutline";
import { outlineRowId, type OutlineHover } from "./outline-hover";

export type OutlineView = "map" | "history";

const VIEWS = [
  { value: "map", label: "Map" },
  { value: "history", label: "History" },
] as const;

export interface OutlinePanelProps {
  state: MapEditorOverlayReturnState;
  /** The top bar's search text */
  filter: string;
  labelsRealm: string | null;
  notesRealm?: string | null;
  climateRealm?: string | null;
  onSelectNation: (nation: SelectedCountry) => void;
  onFlyTo: (lng: number, lat: number) => void;
  onSelectLabel: (id: string) => void;
  onSelectRequest: (id: string) => void;
  onSelectNote?: () => void;
  /** Back to the realm's nations, asking first about an unsaved shape draft */
  onLeaveNation: () => void;
  /** Collapses the whole outline to its strip (the Hide outline button) */
  onCollapse?: () => void;
  /** Reports the row under the pointer or keyboard focus, for the map to highlight */
  onHover?: OutlineHover;
  /** Controlled active tab (when lifted so the collapsed strip can open Map or History directly) */
  view?: OutlineView;
  onViewChange?: (view: OutlineView) => void;
  /** Runs after a Revert in History so the editor refreshes open features */
  onReverted?: (bbox: [number, number, number, number] | null) => void;
  /** Opens the Drafts, checkpoints & compare sheet from the History tab */
  onOpenCheckpoints?: () => void;
}

/**
 * The left panel: the realm's nations (world editor) or one nation's contents, what needs attention, the layers,
 * and the History of edits. Which level shows follows the active nation, so selecting one on the map drills in.
 */
export function OutlinePanel(props: OutlinePanelProps) {
  const {
    state,
    filter,
    labelsRealm,
    notesRealm,
    climateRealm,
    onSelectNation,
    onFlyTo,
    onSelectLabel,
    onSelectRequest,
    onSelectNote,
    onLeaveNation,
    onCollapse,
    onHover,
    view: controlledView,
    onViewChange,
    onReverted,
    onOpenCheckpoints,
  } = props;
  const [uncontrolledView, setUncontrolledView] = useState<OutlineView>("map");
  const view = controlledView ?? uncontrolledView;
  const setView = (next: OutlineView) => {
    onHover?.(null);
    if (onViewChange) onViewChange(next);
    else setUncontrolledView(next);
  };
  const atRealm = state.isWorldMode && !state.activeCountryId;
  const selectedId = atRealm
    ? state.mapSelectedCountry?.featureId
    : state.editor.selectedFeature?.id;

  // Keep the selected row in view when the selection changes from the map or the list
  useEffect(() => {
    if (!selectedId) return;
    const row =
      document.getElementById(outlineRowId({ kind: "nation", featureId: selectedId })) ??
      document.getElementById(outlineRowId({ kind: "feature", featureId: selectedId }));
    row?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-separator flex items-center gap-2 border-b p-2">
        <div className="min-w-0 flex-1">
          <SegmentedControl
            aria-label="Outline view"
            size="sm"
            fullWidth
            asTabs
            options={VIEWS}
            value={view}
            onValueChange={setView}
          />
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Hide outline" onClick={onCollapse}>
          <SidebarCollapse aria-hidden />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {view === "history" ? (
          <HistoryList
            nation={
              state.activeCountryId
                ? { id: state.activeCountryId, name: state.countryInfo?.name ?? state.selectedCountryName ?? "This nation" }
                : null
            }
            onReverted={onReverted}
            onOpenCheckpoints={onOpenCheckpoints}
          />
        ) : atRealm ? (
          <RealmOutline
            state={state}
            filter={filter}
            labelsRealm={labelsRealm}
            notesRealm={notesRealm}
            climateRealm={climateRealm}
            onSelectNation={onSelectNation}
            onFlyTo={onFlyTo}
            onSelectLabel={onSelectLabel}
            onSelectRequest={onSelectRequest}
            onSelectNote={onSelectNote}
            onHover={onHover}
          />
        ) : (
          <NationOutline
            state={state}
            filter={filter}
            onBack={state.isWorldMode ? onLeaveNation : undefined}
            onHover={onHover}
          />
        )}
      </div>
      {view === "map" && <LayersSection state={state} />}
    </div>
  );
}
