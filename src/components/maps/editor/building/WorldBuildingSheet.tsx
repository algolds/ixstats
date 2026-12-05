"use client";

import { useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { SegmentedControl } from "~/components/ui/segmented-control";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import type { TraceImageState } from "../hooks/useTraceImageOverlay";
import { RealmWaterRoutesTab } from "./RealmWaterRoutesTab";
import { ContinentCreatorTab } from "./ContinentCreatorTab";
import { TraceImagePanel } from "./TraceImagePanel";
import { CoastlineTab, DrawNationTab, TerrainAreaTab, TransformAreaTab } from "./WorldBuildingTabs";
import {
  INITIAL_BUILDING_DRAFTS,
  type BuildingFormDrafts,
  type BuildingTab,
  type NationShapeDraft,
  type SketchRequest,
  type TerrainAreaDraft,
} from "./building-types";

export {
  INITIAL_BUILDING_DRAFTS,
  type BuildingFormDrafts,
  type BuildingTab,
  type NationShapeDraft,
  type SketchRequest,
  type TerrainAreaDraft,
};

interface WorldBuildingSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialTab: BuildingTab;
  realm: string | undefined;
  map?: MapLibreMap | null;
  canEditCoastline?: boolean;
  nations: ReadonlyArray<{ featureId: string; displayName: string; countryId: string | null }>;
  countries: ReadonlyArray<{ id: string; name: string }>;
  sketchPoints: ReadonlyArray<[number, number]>;
  sketchTarget: SketchRequest | null;
  /** The drawing bar's Apply: the opening tab runs its action once */
  autoApply?: boolean;
  drafts?: BuildingFormDrafts;
  onDraftsChange?: (next: BuildingFormDrafts) => void;
  onStartSketch: (req: SketchRequest) => void;
  onStartTransform?: () => void;
  onResizeQuick?: (radiusKm: number) => void;
  onClearSketch: () => void;
  trace: TraceImageState | null;
  onTraceChange: (next: TraceImageState | null) => void;
  onFitTraceToView: () => [number, number, number, number] | null;
  onMapChanged: () => void;
}

const TABS = [
  { value: "nation", label: "Nation" },
  { value: "continent", label: "Continent" },
  { value: "coastline", label: "Coastline" },
  { value: "transform", label: "Transform" },
  { value: "terrain", label: "Terrain" },
  { value: "water", label: "Water & routes" },
  { value: "trace", label: "Trace" },
] as const;

function WorldBuildingBody(props: Omit<WorldBuildingSheetProps, "open">) {
  const [tab, setTab] = useState<BuildingTab>(props.initialTab);
  // Only the tab Apply opened runs it, and only until another tab is picked
  const [picked, setPicked] = useState(false);
  const autoApply = !!props.autoApply && !picked;
  const finish = () => {
    props.onOpenChange(false);
    props.onMapChanged();
  };
  const pointsFor = (targetTab: BuildingTab) =>
    props.sketchTarget?.tab === targetTab ? props.sketchPoints : [];
  const drafts = props.drafts;
  const updateDraft = <K extends keyof BuildingFormDrafts>(key: K, next: BuildingFormDrafts[K]) => {
    if (!props.onDraftsChange || !drafts) return;
    props.onDraftsChange({ ...drafts, [key]: next });
  };

  return (
    <div className="space-y-4 p-4">
      <SegmentedControl
        aria-label="Build map tools section"
        fullWidth
        size="sm"
        asTabs
        options={TABS}
        value={tab}
        onValueChange={(next) => {
          setTab(next);
          setPicked(true);
        }}
      />
      {tab === "nation" && (
        <DrawNationTab
          realm={props.realm}
          autoApply={autoApply}
          countries={props.countries}
          sketchPoints={pointsFor("nation")}
          draft={drafts?.nation}
          onDraftChange={drafts ? (next) => updateDraft("nation", next) : undefined}
          onStartSketch={props.onStartSketch}
          onClearSketch={props.onClearSketch}
          onDone={finish}
        />
      )}
      {tab === "continent" && (
        <ContinentCreatorTab
          realm={props.realm}
          autoApply={autoApply}
          map={props.map}
          canEditCoastline={props.canEditCoastline}
          sketchPoints={pointsFor("continent")}
          quick={props.sketchTarget?.tab === "continent" ? props.sketchTarget.quick : undefined}
          onResizeQuick={props.onResizeQuick}
          draft={drafts?.continent}
          onDraftChange={drafts ? (next) => updateDraft("continent", next) : undefined}
          onStartSketch={props.onStartSketch}
          onClearSketch={props.onClearSketch}
          onDone={finish}
        />
      )}
      {tab === "coastline" && (
        <CoastlineTab
          realm={props.realm}
          autoApply={autoApply}
          canEditCoastline={props.canEditCoastline}
          sketchPoints={pointsFor("coastline")}
          initialOperation={
            props.sketchTarget?.tab === "coastline" ? props.sketchTarget.operation : undefined
          }
          onStartSketch={props.onStartSketch}
          onClearSketch={props.onClearSketch}
          onDone={finish}
        />
      )}
      {tab === "transform" && (
        <TransformAreaTab
          realm={props.realm}
          canEditCoastline={props.canEditCoastline}
          nations={props.nations}
          draft={drafts?.transform}
          onDraftChange={drafts ? (next) => updateDraft("transform", next) : undefined}
          onStartTransform={props.onStartTransform}
          onDone={finish}
        />
      )}
      {tab === "terrain" && (
        <TerrainAreaTab
          realm={props.realm}
          autoApply={autoApply}
          canEditCoastline={props.canEditCoastline}
          sketchPoints={pointsFor("terrain")}
          draft={drafts?.terrain}
          onDraftChange={drafts ? (next) => updateDraft("terrain", next) : undefined}
          onStartSketch={props.onStartSketch}
          onClearSketch={props.onClearSketch}
          onDone={finish}
        />
      )}
      {tab === "water" && (
        <RealmWaterRoutesTab
          realm={props.realm}
          autoApply={autoApply}
          sketchPoints={pointsFor("water")}
          initialKind={
            props.sketchTarget?.tab === "water" ? props.sketchTarget.waterKind : undefined
          }
          draft={drafts?.water}
          onDraftChange={drafts ? (next) => updateDraft("water", next) : undefined}
          onStartSketch={props.onStartSketch}
          onClearSketch={props.onClearSketch}
        />
      )}
      {tab === "trace" && (
        <TraceImagePanel
          trace={props.trace}
          onChange={props.onTraceChange}
          onFitToView={props.onFitTraceToView}
        />
      )}
    </div>
  );
}

/** Sheet housing all Batch 3 world-building tools: draw nation, continent creator, coastline, transform, terrain, realm water/routes, and trace image. */
export function WorldBuildingSheet({ open, ...rest }: WorldBuildingSheetProps) {
  return (
    <Sheet open={open} onOpenChange={rest.onOpenChange}>
      <SheetContent className="overflow-y-auto" size="wide">
        <SheetHeader>
          <SheetTitle>Build map tools</SheetTitle>
          <SheetDescription>
            Draw new nations, create continents, edit coastlines, transform regions, generate local
            terrain, trace images, and manage realm-owned rivers, lakes, and routes.
          </SheetDescription>
        </SheetHeader>
        {open && <WorldBuildingBody key={rest.initialTab} {...rest} />}
      </SheetContent>
    </Sheet>
  );
}
