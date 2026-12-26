"use client";

import type { ComponentType } from "react";
import {
  Globe,
  Map as MapIcon,
  MediaImage,
  ScaleFrameEnlarge,
  SeaWaves,
  Triangle,
  Xmark,
} from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import type { BuildingFormDrafts, BuildingTab } from "../building/building-types";
import { ContinentCreatorTab } from "../building/ContinentCreatorTab";
import type { BuildingInspectorControllerProps } from "../building/EditorBuildingHost";
import { RealmWaterRoutesTab } from "../building/RealmWaterRoutesTab";
import { TraceImagePanel } from "../building/TraceImagePanel";
import {
  CoastlineTab,
  DrawNationTab,
  TerrainAreaTab,
  TransformAreaTab,
} from "../building/WorldBuildingTabs";

type IconComponent = ComponentType<{ className?: string }>;

const TOOL_META: Record<BuildingTab, { title: string; icon: IconComponent }> = {
  nation: {
    title: "New nation",
    icon: MapIcon,
  },
  continent: {
    title: "New continent",
    icon: Globe,
  },
  coastline: {
    title: "Coastline",
    icon: SeaWaves,
  },
  terrain: {
    title: "Terrain",
    icon: Triangle,
  },
  transform: {
    title: "Transform",
    icon: ScaleFrameEnlarge,
  },
  water: {
    title: "Water and routes",
    icon: SeaWaves,
  },
  trace: {
    title: "Trace image",
    icon: MediaImage,
  },
};

/**
 * Docked right-sidebar inspector for active world-building tools (`New Nation`, `New Continent`,
 * `Coastline`, `Terrain`, `Transform`, `Water and routes`, and `Trace image`). Keeps the
 * canvas live simultaneously with zero modal obstruction.
 */
export function BuildingInspector(props: BuildingInspectorControllerProps) {
  const { activeTool, drafts, onDraftsChange } = props;
  const meta = TOOL_META[activeTool];
  const Icon = meta.icon;

  const pointsFor = (tab: BuildingTab) =>
    props.sketchTarget?.tab === tab ? props.sketchPoints : [];
  const applyFor = (tab: BuildingTab) =>
    props.sketchTarget?.tab === tab ? props.applySeq : 0;

  const updateDraft = <K extends keyof BuildingFormDrafts>(
    key: K,
    next: BuildingFormDrafts[K]
  ) => {
    onDraftsChange({ ...drafts, [key]: next });
  };

  return (
    <div className="flex flex-col" data-inspector-kind={activeTool === "trace" ? "trace" : "building"}>
      <div className="border-separator bg-surface sticky top-0 z-10 flex items-center justify-between gap-2 border-b px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="bg-fill-3 text-label flex size-7 shrink-0 items-center justify-center rounded-md">
            <Icon className="size-4" aria-hidden />
          </span>
          <h2 className="text-callout text-label truncate font-semibold">{meta.title}</h2>
          {props.sketchTarget?.tab === activeTool && props.sketchPoints.length > 0 && (
            <Badge variant="secondary" className="tabular-nums">
              {props.sketchPoints.length} {props.sketchPoints.length === 1 ? "point" : "points"}
            </Badge>
          )}
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Close ${meta.title}`}
          onClick={props.onClose}
        >
          <Xmark className="size-4" aria-hidden />
        </Button>
      </div>

      <div className="p-4">
        {activeTool === "nation" && (
          <DrawNationTab
            realm={props.realm}
            autoApply={applyFor("nation")}
            countries={props.countries}
            sketchPoints={pointsFor("nation")}
            draft={drafts.nation}
            onDraftChange={(next) => updateDraft("nation", next)}
            onStartSketch={props.onStartSketch}
            onClearSketch={props.onClearSketch}
            onDone={props.onDone}
          />
        )}
        {activeTool === "continent" && (
          <ContinentCreatorTab
            realm={props.realm}
            autoApply={applyFor("continent")}
            map={props.map}
            canEditCoastline={props.canEditCoastline}
            sketchPoints={pointsFor("continent")}
            quick={props.sketchTarget?.tab === "continent" ? props.sketchTarget.quick : undefined}
            onResizeQuick={props.onResizeQuick}
            draft={drafts.continent}
            onDraftChange={(next) => updateDraft("continent", next)}
            onStartSketch={props.onStartSketch}
            onClearSketch={props.onClearSketch}
            onDone={props.onDone}
          />
        )}
        {activeTool === "coastline" && (
          <CoastlineTab
            realm={props.realm}
            autoApply={applyFor("coastline")}
            canEditCoastline={props.canEditCoastline}
            sketchPoints={pointsFor("coastline")}
            initialOperation={
              props.sketchTarget?.tab === "coastline" ? props.sketchTarget.operation : undefined
            }
            onStartSketch={props.onStartSketch}
            onClearSketch={props.onClearSketch}
            onDone={props.onDone}
          />
        )}
        {activeTool === "transform" && (
          <TransformAreaTab
            realm={props.realm}
            canEditCoastline={props.canEditCoastline}
            nations={props.nations}
            draft={drafts.transform}
            onDraftChange={(next) => updateDraft("transform", next)}
            onDone={props.onDone}
          />
        )}
        {activeTool === "terrain" && (
          <TerrainAreaTab
            realm={props.realm}
            autoApply={applyFor("terrain")}
            canEditCoastline={props.canEditCoastline}
            sketchPoints={pointsFor("terrain")}
            draft={drafts.terrain}
            onDraftChange={(next) => updateDraft("terrain", next)}
            onStartSketch={props.onStartSketch}
            onClearSketch={props.onClearSketch}
            onDone={props.onDone}
          />
        )}
        {activeTool === "water" && (
          <RealmWaterRoutesTab
            realm={props.realm}
            autoApply={applyFor("water")}
            sketchPoints={pointsFor("water")}
            initialKind={
              props.sketchTarget?.tab === "water" ? props.sketchTarget.waterKind : undefined
            }
            draft={drafts.water}
            onDraftChange={(next) => updateDraft("water", next)}
            onStartSketch={props.onStartSketch}
            onClearSketch={props.onClearSketch}
          />
        )}
        {activeTool === "trace" && (
          <TraceImagePanel
            trace={props.trace}
            onChange={props.onTraceChange}
            onFitToView={props.onFitTraceToView}
          />
        )}
      </div>
    </div>
  );
}
