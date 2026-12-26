"use client";

import {
  Eye,
  EyeClosed,
  Globe,
  Map as MapIcon,
  MediaImage,
  ScaleFrameEnlarge,
  SeaWaves,
  Triangle,
} from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import type { BuildingTab } from "../building/building-types";
import type { TraceImageState } from "../hooks/useTraceImageOverlay";
import { NEEDS_COASTLINE, PermissionTip } from "./PermissionTip";

interface WorldOverviewInspectorProps {
  realmName: string;
  nationCount: number;
  unclaimedCount: number;
  canEdit: boolean;
  canEditCoastline: boolean;
  trace: TraceImageState | null;
  onToggleTraceVisible: () => void;
  onActivateTool: (tool: BuildingTab) => void;
}

interface QuickToolItem {
  tool: BuildingTab;
  label: string;
  icon: typeof Globe;
  needsCoastline?: boolean;
}

const QUICK_TOOLS: readonly QuickToolItem[] = [
  { tool: "nation", label: "New nation", icon: MapIcon },
  { tool: "continent", label: "New continent", icon: Globe, needsCoastline: true },
  { tool: "coastline", label: "Coastline", icon: SeaWaves, needsCoastline: true },
  { tool: "terrain", label: "Terrain", icon: Triangle, needsCoastline: true },
  { tool: "transform", label: "Transform", icon: ScaleFrameEnlarge },
  { tool: "water", label: "Water and routes", icon: SeaWaves },
  { tool: "trace", label: "Trace image", icon: MediaImage },
];

/**
 * Default World Mode right sidebar when no nation or tool is active: summarizes realm stats,
 * surfaces any loaded trace reference image, and offers 1-click access to world-building tools.
 */
export function WorldOverviewInspector({
  realmName,
  nationCount,
  unclaimedCount,
  canEdit,
  canEditCoastline,
  trace,
  onToggleTraceVisible,
  onActivateTool,
}: WorldOverviewInspectorProps) {
  return (
    <div className="space-y-4 p-4" data-inspector-kind="world-overview">
      <div className="space-y-1.5">
        <h2 className="text-callout text-label font-semibold">{realmName}</h2>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="secondary" className="tabular-nums">
            {nationCount} {nationCount === 1 ? "nation" : "nations"}
          </Badge>
          {unclaimedCount > 0 && (
            <Badge variant="secondary" className="tabular-nums">
              {unclaimedCount} unclaimed
            </Badge>
          )}
        </div>
      </div>

      {trace && (
        <div className="bg-fill-3/50 border-separator flex items-center justify-between gap-2 rounded-md border px-2.5 py-2">
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
            onClick={() => onActivateTool("trace")}
          >
            <MediaImage className="text-label-secondary size-4 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="text-footnote text-label truncate font-medium">{trace.fileName}</p>
              <p className="text-caption-1 text-label-secondary">Trace image</p>
            </div>
          </button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={trace.visible ? "Hide trace image" : "Show trace image"}
            onClick={onToggleTraceVisible}
          >
            {trace.visible ? (
              <Eye className="size-4" aria-hidden />
            ) : (
              <EyeClosed className="size-4" aria-hidden />
            )}
          </Button>
        </div>
      )}

      {canEdit && (
        <div className="space-y-2">
          <span className="text-caption-1 text-label-secondary block font-medium">
            World building
          </span>
          <div className="flex flex-col gap-1.5">
            {QUICK_TOOLS.map(({ tool, label, icon: Icon, needsCoastline }) => {
              const disabled = Boolean(needsCoastline && !canEditCoastline);
              return (
                <PermissionTip key={tool} reason={disabled && NEEDS_COASTLINE} className="w-full">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    className="w-full justify-start gap-2.5 text-left"
                    onClick={() => onActivateTool(tool)}
                  >
                    <Icon className="text-label-secondary size-4 shrink-0" aria-hidden />
                    <span className="truncate">{label}</span>
                  </Button>
                </PermissionTip>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
