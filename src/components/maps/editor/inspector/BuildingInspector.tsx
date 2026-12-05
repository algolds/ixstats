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

const TOOL_META: Record<BuildingTab, { title: string; subtitle: string; icon: IconComponent }> = {
  nation: {
    title: "New nation",
    subtitle: "Draw border directly on the map",
    icon: MapIcon,
  },
  continent: {
    title: "New continent",
    subtitle: "Draw area & preview UPG v2 terrain",
    icon: Globe,
  },
  coastline: {
    title: "Coastline",
    subtitle: "Grow, cut, or sculpt islands",
    icon: SeaWaves,
  },
  terrain: {
    title: "Terrain",
    subtitle: "Generate local elevation & relief",
    icon: Triangle,
  },
  transform: {
    title: "Transform",
    subtitle: "Move, rotate, or scale on the globe",
    icon: ScaleFrameEnlarge,
  },
  water: {
    title: "Realm water & routes",
    subtitle: "Draw border-crossing rivers, lakes & routes",
    icon: SeaWaves,
  },
  trace: {
    title: "Trace image",
    subtitle: "Align a reference scan beneath editor layers",
    icon: MediaImage,
  },
};

/**
 * Docked right-sidebar inspector for active world-building tools (`New Nation`, `New Continent`,
 * `Coastline`, `Terrain`, `Transform`, `Realm Water & Routes`, and `Trace Image`). Keeps the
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
      <div className="border-separator bg-surface/95 sticky top-0 z-10 flex items-start justify-between gap-2 border-b px-4 py-3 backdrop-blur-sm">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="bg-fill-3 text-label mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md">
            <Icon className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-callout text-label truncate font-semibold">{meta.title}</h2>
              {props.sketchTarget?.tab === activeTool && props.sketchPoints.length > 0 && (
                <Badge variant="secondary" className="tabular-nums">
                  {props.sketchPoints.length} pts
                </Badge>
              )}
            </div>
            <p className="text-caption-1 text-label-secondary">{meta.subtitle}</p>
          </div>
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
