"use client";

import { useEffect, useState } from "react";
import { Settings, Magnet } from "iconoir-react";
import { Popover, PopoverTrigger, PopoverContent } from "~/components/ui/popover";
import { Button } from "~/components/ui/button";
import { Slider } from "~/components/ui/slider";
import { Switch } from "~/components/ui/switch";
import type { ProjectionMode } from "~/lib/maps/map-config";
import {
  getSnapEnabled,
  setSnapEnabled,
  getSnapTolerance,
  setSnapTolerance,
  subscribeEditorPrefs,
} from "~/lib/maps/editor-prefs";
import { MapViewSettings } from "./MapViewSettings";

interface MapSettingsPopoverProps {
  projectionMode?: ProjectionMode;
  onProjectionChange?: (mode: ProjectionMode) => void;
  /** The realm has an elevation model: offer 3D terrain and its exaggeration. */
  hasTerrain?: boolean;
}

/**
 * The map editor's settings (EditorTopBar): the map's view and snapping. The world map has no toolbar settings: its
 * view settings live in Halo's Settings (MapsHalo), and theme and account are Halo's too.
 */
export function MapSettingsPopover({
  projectionMode,
  onProjectionChange,
  hasTerrain = false,
}: MapSettingsPopoverProps) {
  const [snapEnabled, setSnapEnabledState] = useState(getSnapEnabled);
  const [snapTol, setSnapTolState] = useState(getSnapTolerance);
  useEffect(
    () =>
      subscribeEditorPrefs(() => {
        setSnapEnabledState(getSnapEnabled());
        setSnapTolState(getSnapTolerance());
      }),
    []
  );
  const showView = !!projectionMode && !!onProjectionChange;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-label-secondary"
          title="Map settings"
          aria-label="Map settings"
        >
          <Settings aria-hidden className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        className="rounded-card mt-2 w-60 p-3"
        sideOffset={8}
      >
        {showView && (
          <MapViewSettings
            projectionMode={projectionMode}
            onProjectionChange={onProjectionChange}
            hasTerrain={hasTerrain}
          />
        )}

        <div className={showView ? "mt-3 space-y-2" : "space-y-2"}>
          <div className="flex items-center justify-between">
            <span className="text-label text-footnote flex items-center gap-2 font-medium">
              <Magnet className="h-3 w-3" aria-hidden />
              Snap
            </span>
            <Switch
              checked={snapEnabled}
              aria-label="Snap to features"
              onCheckedChange={(next) => {
                setSnapEnabled(next);
                setSnapEnabledState(next);
              }}
            />
          </div>
          {snapEnabled && (
            <div className="flex items-center gap-2">
              <Slider
                aria-label="Snap tolerance"
                min={0.001}
                max={0.1}
                step={0.001}
                value={[snapTol]}
                onValueChange={([v]) => {
                  if (v === undefined) return;
                  setSnapTolerance(v);
                  setSnapTolState(v);
                }}
                className="flex-1 py-2"
              />
              <span className="text-label-secondary text-footnote w-10 text-right tabular-nums">
                {snapTol.toFixed(3)}°
              </span>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
