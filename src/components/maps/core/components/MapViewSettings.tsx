"use client";

import { useId } from "react";
import { EXAGGERATION_RANGE } from "~/lib/maps/terrain";
import type { ProjectionMode } from "~/lib/maps/map-config";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { Slider } from "~/components/ui/slider";
import { Switch } from "~/components/ui/switch";
import { setTerrainPrefs, useTerrainPrefs } from "../hooks/useTerrainPrefs";

const PROJECTION_OPTIONS = [
  { value: "globe", label: "Globe" },
  { value: "mercator", label: "Flat" },
  { value: "dynamic", label: "Auto" },
];

export interface MapViewSettingsProps {
  projectionMode: ProjectionMode;
  onProjectionChange: (mode: ProjectionMode) => void;
  /** The realm has an elevation model: offer 3D terrain and its exaggeration. */
  hasTerrain: boolean;
}

/** How the map is drawn: its projection and, with an elevation model, 3D terrain. Halo's Settings and the editor's popover. */
export function MapViewSettings({
  projectionMode,
  onProjectionChange,
  hasTerrain,
}: MapViewSettingsProps) {
  const terrain = useTerrainPrefs();
  const projectionId = useId();
  const terrainId = useId();
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <span id={projectionId} className="text-label text-footnote block font-medium">
          Projection
        </span>
        <SegmentedControl
          aria-labelledby={projectionId}
          options={PROJECTION_OPTIONS}
          value={projectionMode}
          onValueChange={(mode) => onProjectionChange(mode as ProjectionMode)}
          size="sm"
          fullWidth
        />
      </div>

      {hasTerrain && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span id={terrainId} className="text-label text-footnote font-medium">
              3D terrain
            </span>
            <Switch
              checked={terrain.mode !== "off"}
              aria-labelledby={terrainId}
              onCheckedChange={(on) => setTerrainPrefs({ mode: on ? "auto" : "off" })}
            />
          </div>
          {terrain.mode !== "off" && (
            <div className="flex items-center gap-2">
              <Slider
                aria-label="Terrain exaggeration"
                min={EXAGGERATION_RANGE.min}
                max={EXAGGERATION_RANGE.max}
                step={EXAGGERATION_RANGE.step}
                value={[terrain.exaggeration]}
                onValueChange={([v]) => v !== undefined && setTerrainPrefs({ exaggeration: v })}
                className="flex-1 py-2"
              />
              <span className="text-label-secondary text-footnote w-10 text-right tabular-nums">
                {terrain.exaggeration.toFixed(2)}×
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
