"use client";

import { useState } from "react";
import { SegmentedControl } from "~/components/ui/segmented-control";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";
import { HistoryList } from "./HistoryList";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import { LayersSection } from "./LayersSection";
import { NationOutline } from "./NationOutline";
import { RealmOutline } from "./RealmOutline";

type OutlineView = "map" | "history";

const VIEWS = [
  { value: "map", label: "Map" },
  { value: "history", label: "History" },
] as const;

interface OutlinePanelProps {
  state: MapEditorOverlayReturnState;
  /** The top bar's search text */
  filter: string;
  labelsRealm: string | null;
  onSelectNation: (nation: SelectedCountry) => void;
  onFlyTo: (lng: number, lat: number) => void;
  onSelectLabel: (id: string) => void;
  onSelectRequest: (id: string) => void;
  /** Back to the realm's nations, asking first about an unsaved shape draft */
  onLeaveNation: () => void;
}

/**
 * The left panel: the realm's nations (world editor) or one nation's contents, what needs attention, the layers,
 * and the History of edits. Which level shows follows the active nation, so selecting one on the map drills in.
 */
export function OutlinePanel(props: OutlinePanelProps) {
  const { state, filter, labelsRealm, onSelectNation, onFlyTo, onSelectLabel, onSelectRequest, onLeaveNation } = props;
  const [view, setView] = useState<OutlineView>("map");
  const atRealm = state.isWorldMode && !state.activeCountryId;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-separator border-b p-2">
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
      <div className="min-h-0 flex-1 overflow-y-auto">
        {view === "history" ? (
          <HistoryList />
        ) : atRealm ? (
          <RealmOutline
            state={state}
            filter={filter}
            labelsRealm={labelsRealm}
            onSelectNation={onSelectNation}
            onFlyTo={onFlyTo}
            onSelectLabel={onSelectLabel}
            onSelectRequest={onSelectRequest}
          />
        ) : (
          <NationOutline
            state={state}
            filter={filter}
            onBack={state.isWorldMode ? onLeaveNation : undefined}
          />
        )}
      </div>
      {view === "map" && <LayersSection state={state} />}
    </div>
  );
}
