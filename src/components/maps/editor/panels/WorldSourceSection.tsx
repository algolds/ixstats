"use client";

import { useId } from "react";
import Link from "next/link";
import { DiceFive, EditPencil, Trash, Upload } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { realmManageHref } from "~/lib/maps/realm-world-editor";
import type { WorldControls, WorldSource } from "~/lib/worldgen/world-controls";
import { WorldPresetPicker } from "./WorldPresetPicker";

/** Whether the realm's own map can stand in as the source: it has land/borders, and they have loaded. */
export type RealmMapState = "none" | "loading" | "failed" | "ready";

const MAX_SEED = 2 ** 31 - 1;

export interface WorldSketchControls {
  continentCount: number;
  drawing: boolean;
  pointCount: number;
  onStartDraw: () => void;
  onFinishDraw: () => void;
  onUndoPoint: () => void;
  onCancelDraw: () => void;
  onClearAll: () => void;
  onUploadMask?: (file: File) => void;
}

interface WorldSourceSectionProps {
  controls: Pick<WorldControls, "source" | "preset">;
  seed: number;
  realmMap: RealmMapState;
  hasBorders?: boolean;
  keepBorders?: boolean;
  onKeepBordersChange?: (keep: boolean) => void;
  sketch?: WorldSketchControls;
  /** The realm's slug, for the link to Map import */
  realmSlug: string | null;
  /** Asks for the realm's map layers again, after they could not be loaded */
  onRetryMap: () => void;
  onPickSource: (source: WorldSource) => void;
  onPickPreset: (slug: string) => void;
  onCommitSeed: (seed: number) => void;
  onReroll: () => void;
}

export function WorldSourceSection({
  controls,
  seed,
  realmMap,
  hasBorders = true,
  keepBorders = true,
  onKeepBordersChange,
  sketch,
  realmSlug,
  onRetryMap,
  onPickSource,
  onPickPreset,
  onCommitSeed,
  onReroll,
}: WorldSourceSectionProps) {
  const seedId = useId();
  const sourceId = useId();
  const uploadId = useId();
  const commitSeed = (text: string) => {
    const next = Number(text);
    if (Number.isInteger(next) && next >= 1 && next <= MAX_SEED && next !== seed)
      onCommitSeed(next);
  };

  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <span id={sourceId} className="text-label text-footnote">
          Source
        </span>
        <SegmentedControl
          aria-labelledby={sourceId}
          size="sm"
          fullWidth
          value={controls.source}
          onValueChange={onPickSource}
          options={[
            { value: "preset", label: "Preset" },
            { value: "realm-map", label: "This realm's map", disabled: realmMap !== "ready" },
            ...(sketch ? [{ value: "sketch" as const, label: "Sketch" }] : []),
          ]}
        />
        {realmMap === "none" && controls.source !== "sketch" && (
          <p className="text-label-secondary text-caption">
            This realm has no map to build on yet.{" "}
            {realmSlug && (
              <Link className="text-tint underline" href={realmManageHref(realmSlug, "map-import")}>
                Import one under Map import
              </Link>
            )}
          </p>
        )}
        {realmMap === "loading" && (
          <p className="text-label-secondary text-caption">Loading the realm's map.</p>
        )}
        {realmMap === "failed" && (
          <div className="space-y-1">
            <p className="text-label-secondary text-caption">
              The realm's map could not be loaded, so a world can't be built around it.
            </p>
            <Button type="button" size="xs" variant="outline" onClick={onRetryMap}>
              Try again
            </Button>
          </div>
        )}
        {controls.source === "preset" && (
          <WorldPresetPicker
            aria-label="Preset"
            realmSlug={realmSlug}
            value={controls.preset}
            onValueChange={onPickPreset}
          />
        )}
        {controls.source === "realm-map" && (
          <div className="space-y-2">
            <p className="text-label-secondary text-caption">
              {hasBorders
                ? "The land stays as the realm drew it. Climate, rivers, lakes and elevation are generated around it."
                : "This realm has landmasses with no borders yet. Climate, elevation, hydrology, and optional nation slots will be generated around your continents."}
            </p>
            {hasBorders && onKeepBordersChange && (
              <label className="text-footnote text-label flex cursor-pointer items-center gap-2">
                <Checkbox
                  checked={keepBorders}
                  onCheckedChange={(checked) => onKeepBordersChange(checked === true)}
                />
                Keep existing borders
              </label>
            )}
          </div>
        )}
        {controls.source === "sketch" && sketch && (
          <div className="bg-fill-3/40 border-separator space-y-2 rounded-control border p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption text-label font-medium">Continent shapes</span>
              <Badge variant="secondary">{sketch.continentCount} sketched</Badge>
            </div>
            <p className="text-caption text-label-secondary">
              Sketch one or more continent polygons directly on the map, or upload a black-and-white
              landmask PNG (white = land, black = ocean).
            </p>
            {!sketch.drawing ? (
              <div className="flex flex-wrap gap-1.5">
                <Button type="button" size="xs" variant="secondary" onClick={sketch.onStartDraw}>
                  <EditPencil className="size-3.5" aria-hidden />
                  {sketch.continentCount > 0 ? "Add continent" : "Draw continent"}
                </Button>
                {sketch.onUploadMask && (
                  <>
                    <input
                      id={uploadId}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) sketch.onUploadMask?.(file);
                        e.target.value = "";
                      }}
                    />
                    <Button type="button" size="xs" variant="outline" asChild>
                      <label htmlFor={uploadId} className="cursor-pointer">
                        <Upload className="size-3.5" aria-hidden />
                        Landmask PNG
                      </label>
                    </Button>
                  </>
                )}
                {sketch.continentCount > 0 && (
                  <Button type="button" size="xs" variant="ghost" onClick={sketch.onClearAll}>
                    <Trash className="size-3.5" aria-hidden />
                    Clear
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-caption text-label-secondary">
                  Click map ({sketch.pointCount} pts)
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={sketch.pointCount === 0}
                  onClick={sketch.onUndoPoint}
                >
                  Undo
                </Button>
                <Button
                  type="button"
                  size="xs"
                  disabled={sketch.pointCount < 3}
                  onClick={sketch.onFinishDraw}
                >
                  Finish
                </Button>
                <Button type="button" size="xs" variant="ghost" onClick={sketch.onCancelDraw}>
                  Cancel
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="space-y-1">
        <Label htmlFor={seedId} className="text-footnote">
          Seed
        </Label>
        <div className="flex items-center gap-2">
          {/* Re-keyed by the seed, so a reroll replaces what was typed */}
          <Input
            key={seed}
            id={seedId}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_SEED}
            defaultValue={seed}
            onBlur={(event) => commitSeed(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitSeed(event.currentTarget.value);
            }}
            className="tabular-nums"
          />
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={onReroll}
            aria-label="Reroll seed"
            title="Reroll seed"
          >
            <DiceFive aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  );
}
