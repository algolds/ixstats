"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { DiceFive, EditPencil, Eye, Triangle as Mountain } from "iconoir-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { SegmentedControl } from "~/components/ui/segmented-control";
import { Slider } from "~/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip";
import { useNotify } from "~/hooks/useNotify";
import { useWorldGenerator } from "~/hooks/useWorldGenerator";
import type { ContinentPatchResult } from "~/lib/worldgen/continent-patch";
import { createWorldWorker } from "~/lib/worldgen/worker/create-world-worker";
import { api } from "~/trpc/react";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";
import { EMPTY_FC, upsertGeoJSONLayers, type SourcelessLayer } from "../utils/map-helpers";
import { sketchArea } from "~/lib/maps/editor/drawing/sketch";
import { useAutoApply } from "./useAutoApply";
import {
  INITIAL_CONTINENT_DRAFT,
  type ContinentCreatorDraft,
  type SketchRequest,
} from "./building-types";

export { INITIAL_CONTINENT_DRAFT, type ContinentCreatorDraft };

const PREVIEW_SOURCES = [
  "editor-continent-preview-land",
  "editor-continent-preview-alt",
  "editor-continent-preview-rivers",
  "editor-continent-preview-nations",
] as const;

const LAND_PREVIEW_LAYERS: SourcelessLayer[] = [
  {
    id: "editor-continent-preview-land-fill",
    type: "fill",
    paint: { "fill-color": "#e8e5da", "fill-opacity": 0.75 },
  },
  {
    id: "editor-continent-preview-land-stroke",
    type: "line",
    paint: { "line-color": "#10b981", "line-width": 2 },
  },
];

const ALT_PREVIEW_LAYERS: SourcelessLayer[] = [
  {
    id: "editor-continent-preview-alt-fill",
    type: "fill",
    paint: { "fill-color": ["coalesce", ["get", "fill"], "#a8c995"], "fill-opacity": 0.55 },
  },
];

const RIVER_PREVIEW_LAYERS: SourcelessLayer[] = [
  {
    id: "editor-continent-preview-rivers-line",
    type: "line",
    paint: { "line-color": "#0284c7", "line-width": 1.6, "line-opacity": 0.85 },
  },
];

const NATION_PREVIEW_LAYERS: SourcelessLayer[] = [
  {
    id: "editor-continent-preview-nations-stroke",
    type: "line",
    paint: { "line-color": "#f59e0b", "line-width": 1.5, "line-dasharray": [3, 2] },
  },
];

/** Outside the component: the React Compiler skips value blocks inside try/catch */
function drawContinentPreview(map: MapLibreMap, preview: ContinentPatchResult) {
  try {
    upsertGeoJSONLayers(
      map,
      "editor-continent-preview-land",
      preview.layers.background.features.length > 0 ? preview.layers.background : EMPTY_FC,
      LAND_PREVIEW_LAYERS
    );
    upsertGeoJSONLayers(
      map,
      "editor-continent-preview-alt",
      preview.layers.altitudes.features.length > 0 ? preview.layers.altitudes : EMPTY_FC,
      ALT_PREVIEW_LAYERS
    );
    upsertGeoJSONLayers(
      map,
      "editor-continent-preview-rivers",
      preview.layers.rivers.features.length > 0 ? preview.layers.rivers : EMPTY_FC,
      RIVER_PREVIEW_LAYERS
    );
    upsertGeoJSONLayers(
      map,
      "editor-continent-preview-nations",
      preview.layers.political.features.length > 0 ? preview.layers.political : EMPTY_FC,
      NATION_PREVIEW_LAYERS
    );
  } catch {
    // Style may be reloading.
  }
}

const PREVIEW_TIMEOUT_MS = 30_000;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function clearContinentPreview(map: MapLibreMap | null | undefined) {
  if (!map) return;
  try {
    const layers = map.getStyle()?.layers ?? [];
    for (let i = layers.length - 1; i >= 0; i--) {
      const l = layers[i];
      if (l?.id.startsWith("editor-continent-preview-") && map.getLayer(l.id)) {
        map.removeLayer(l.id);
      }
    }
    for (const src of PREVIEW_SOURCES) {
      if (map.getSource(src)) map.removeSource(src);
    }
  } catch {
    // Map style may already be torn down.
  }
}

interface ContinentCreatorTabProps {
  realm: string | undefined;
  /** The drawing bar's Apply: runs the preview at once */
  autoApply?: boolean | number;
  map?: MapLibreMap | null;
  canEditCoastline?: boolean;
  sketchPoints: ReadonlyArray<[number, number]>;
  /** Set for a ready-made area from a right-click: it gets a Size slider */
  quick?: SketchRequest["quick"];
  onResizeQuick?: (radiusKm: number) => void;
  draft?: ContinentCreatorDraft;
  onDraftChange?: (next: ContinentCreatorDraft) => void;
  onStartSketch: (req: SketchRequest) => void;
  onClearSketch: () => void;
  onDone: () => void;
}

/**
 * Region-scoped Continent Creator: draw an ocean or land area on the live map, preview UPG v2
 * coastline, canonical 9-zone elevation, climate, rivers, lakes, and optional unclaimed nations
 * in a Web Worker, then apply atomically as one revertable History entry (preserving claimed nations).
 */
export function ContinentCreatorTab({
  realm,
  autoApply,
  map,
  canEditCoastline = true,
  sketchPoints,
  quick,
  onResizeQuick,
  draft,
  onDraftChange,
  onStartSketch,
  onClearSketch,
  onDone,
}: ContinentCreatorTabProps) {
  const notify = useNotify();
  const utils = api.useUtils();
  const generator = useWorldGenerator(createWorldWorker);
  const [localForm, setLocalForm] = useState<ContinentCreatorDraft>(INITIAL_CONTINENT_DRAFT);
  const [preview, setPreview] = useState<ContinentPatchResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const mountedRef = useRef(true);
  const previewSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      previewSeqRef.current += 1;
    };
  }, []);

  const form = draft ?? localForm;
  const setForm = (updater: (prev: ContinentCreatorDraft) => ContinentCreatorDraft) => {
    const next = updater(form);
    if (onDraftChange) onDraftChange(next);
    else setLocalForm(next);
  };

  const area = sketchArea(sketchPoints);

  // Render live worker preview layers onto the shared map and clean them up on unmount/reset.
  useEffect(() => {
    if (!map) return;
    if (!preview) {
      clearContinentPreview(map);
      return;
    }
    drawContinentPreview(map, preview);
    return () => clearContinentPreview(map);
  }, [map, preview]);

  const applyMutation = api.geoEditor.applyContinentPatch.useMutation({
    onSuccess: (res) => {
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      void utils.geoEditor.terrainUpdateStatus.invalidate();
      setPreview(null);
      clearContinentPreview(map);
      notify.success(
        res.mode === "new-continent" ? "Continent created" : "Terrain regenerated",
        `${res.stats.altitudeBands} canonical elevation bands, ${res.stats.rivers} rivers, ${res.stats.nations} unclaimed nations.`
      );
      onClearSketch();
      onDone();
    },
    onError: (err) => notify.error("Could not apply continent patch", err.message),
  });

  /** Generates the preview in the worker and draws it; ignores stale/unmounted settlements */
  const runPreview = (areaPolygon: NonNullable<typeof area>, seq: number) => {
    const seed = Math.max(1, Number(form.seed) || 2048);
    return withTimeout(
      generator.generateContinentPatch({
        areaPolygon,
        mode: form.mode,
        params: {
          seed,
          reliefStrength: form.reliefStrength / 100,
          mountainChains: form.mountainChains,
          islandShare: form.islandShare / 100,
          includeClimate: form.includeClimate,
          includeRivers: form.includeRivers,
          includeLakes: form.includeLakes,
          includeNations: form.mode === "new-continent" && form.includeNations,
          nationCount: form.nationCount,
        },
      }),
      PREVIEW_TIMEOUT_MS,
      "Continent preview timed out. Try a smaller area or retry."
    ).then(
      (result) => {
        if (!mountedRef.current || previewSeqRef.current !== seq) return;
        setPreview(result);
      },
      (err) => {
        if (!mountedRef.current || previewSeqRef.current !== seq) return;
        notify.error(
          "Preview failed",
          err instanceof Error ? err.message : "Could not generate preview"
        );
      }
    );
  };

  // A promise chain, not try/finally: the React Compiler skips functions with a finally clause
  const handlePreview = () => {
    if (!area) return;
    const seq = previewSeqRef.current + 1;
    previewSeqRef.current = seq;
    setPreviewing(true);
    void runPreview(area, seq).finally(() => {
      if (mountedRef.current && previewSeqRef.current === seq) {
        setPreviewing(false);
      }
    });
  };

  useAutoApply(autoApply, handlePreview);

  const applyButton = (
    <Button
      className="flex-1"
      disabled={!canEditCoastline || !area || applyMutation.isPending}
      onClick={() => {
        if (!area) return;
        applyMutation.mutate({
          realm,
          mode: form.mode,
          areaGeometry: area,
          continentName: form.continentName.trim() || undefined,
          seed: Math.max(1, Number(form.seed) || 2048),
          reliefStrength: form.reliefStrength / 100,
          mountainChains: form.mountainChains,
          islandShare: form.islandShare / 100,
          includeClimate: form.includeClimate,
          includeRivers: form.includeRivers,
          includeLakes: form.includeLakes,
          includeNations: form.mode === "new-continent" && form.includeNations,
          nationCount: form.nationCount,
        });
      }}
    >
      <Mountain className="size-4" aria-hidden />
      {applyMutation.isPending
        ? "Applying…"
        : form.mode === "new-continent"
          ? "Apply continent"
          : "Apply terrain"}
    </Button>
  );

  return (
    <div className="space-y-4">
      <SegmentedControl
        aria-label="Continent creator mode"
        size="sm"
        fullWidth
        value={form.mode}
        onValueChange={(mode) => {
          previewSeqRef.current += 1;
          setPreviewing(false);
          setPreview(null);
          setForm((prev) => ({ ...prev, mode }));
        }}
        options={[
          { value: "new-continent", label: "New continent" },
          { value: "terrain-only", label: "Regenerate terrain" },
        ]}
      />

      <p className="text-footnote text-label-secondary">
        {form.mode === "new-continent"
          ? "Draw an ocean or unclaimed area to sculpt a new UPG v2 continent with canonical elevation, climate, rivers, and optional unclaimed nations. Claimed nations are never touched."
          : "Draw an area over existing landmass to regenerate canonical 9-zone elevation and hydrology inside that region."}
      </p>

      <div className="flex items-center justify-between gap-2">
        <Button
          variant="secondary"
          disabled={!canEditCoastline}
          onClick={() =>
            onStartSketch({
              tab: "continent",
              kind: "polygon",
              label: form.mode === "new-continent" ? "New continent area" : "Terrain area",
            })
          }
        >
          <EditPencil className="size-4" aria-hidden />
          {area ? `Redraw area (${sketchPoints.length} pts)` : "Draw area on map"}
        </Button>
        {area && !quick && <Badge variant="secondary">{sketchPoints.length} pts</Badge>}
      </div>

      {quick && onResizeQuick && (
        <div>
          <span className="text-caption text-label-secondary block tabular-nums">
            Size ({Math.round(quick.radiusKm * 2).toLocaleString()} km across)
          </span>
          <Slider
            aria-label="Area size"
            min={Math.round(quick.baseKm / 4)}
            max={Math.round(quick.baseKm * 3)}
            step={Math.max(1, Math.round(quick.baseKm / 40))}
            defaultValue={[quick.radiusKm]}
            onValueCommit={([v]) => {
              if (v === undefined) return;
              // The area changed: a preview of the old one would mislead
              previewSeqRef.current += 1;
              setPreviewing(false);
              setPreview(null);
              onResizeQuick(v);
            }}
            className="py-2"
          />
        </div>
      )}

      {form.mode === "new-continent" && (
        <Input
          aria-label="Continent name"
          placeholder="Continent name (optional)"
          value={form.continentName}
          onChange={(e) => setForm((prev) => ({ ...prev, continentName: e.target.value }))}
        />
      )}

      <div className="flex items-center gap-2">
        <Input
          aria-label="Continent seed"
          type="number"
          min={1}
          value={form.seed}
          onChange={(e) => setForm((prev) => ({ ...prev, seed: e.target.value }))}
          className="tabular-nums"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Reroll continent seed"
          onClick={() =>
            setForm((prev) => ({ ...prev, seed: String(1 + Math.floor(Math.random() * 999999)) }))
          }
        >
          <DiceFive className="size-4" aria-hidden />
        </Button>
      </div>

      <div className="space-y-3">
        <div>
          <span className="text-caption text-label-secondary block tabular-nums">
            Relief strength ({form.reliefStrength}%)
          </span>
          <Slider
            aria-label="Relief strength"
            min={20}
            max={100}
            step={5}
            value={[form.reliefStrength]}
            onValueChange={([v]) =>
              v !== undefined && setForm((p) => ({ ...p, reliefStrength: v }))
            }
            className="py-2"
          />
        </div>
        <div>
          <span className="text-caption text-label-secondary block tabular-nums">
            Mountain chains ({form.mountainChains})
          </span>
          <Slider
            aria-label="Mountain chains"
            min={1}
            max={6}
            step={1}
            value={[form.mountainChains]}
            onValueChange={([v]) =>
              v !== undefined && setForm((p) => ({ ...p, mountainChains: v }))
            }
            className="py-2"
          />
        </div>
        {form.mode === "new-continent" && (
          <div>
            <span className="text-caption text-label-secondary block tabular-nums">
              Offshore islands ({form.islandShare}%)
            </span>
            <Slider
              aria-label="Offshore islands"
              min={0}
              max={45}
              step={5}
              value={[form.islandShare]}
              onValueChange={([v]) => v !== undefined && setForm((p) => ({ ...p, islandShare: v }))}
              className="py-2"
            />
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="text-footnote text-label flex cursor-pointer items-center gap-2">
          <Checkbox
            checked={form.includeClimate}
            onCheckedChange={(c) => setForm((p) => ({ ...p, includeClimate: c === true }))}
          />
          Climate zones
        </label>
        <label className="text-footnote text-label flex cursor-pointer items-center gap-2">
          <Checkbox
            checked={form.includeRivers}
            onCheckedChange={(c) => setForm((p) => ({ ...p, includeRivers: c === true }))}
          />
          Rivers
        </label>
        <label className="text-footnote text-label flex cursor-pointer items-center gap-2">
          <Checkbox
            checked={form.includeLakes}
            onCheckedChange={(c) => setForm((p) => ({ ...p, includeLakes: c === true }))}
          />
          Lakes
        </label>
        {form.mode === "new-continent" && (
          <label className="text-footnote text-label flex cursor-pointer items-center gap-2">
            <Checkbox
              checked={form.includeNations}
              onCheckedChange={(c) => setForm((p) => ({ ...p, includeNations: c === true }))}
            />
            Nation slots ({form.nationCount})
          </label>
        )}
      </div>

      {form.mode === "new-continent" && form.includeNations && (
        <div>
          <span className="text-caption text-label-secondary block tabular-nums">
            Unclaimed nation slots ({form.nationCount})
          </span>
          <Slider
            aria-label="Unclaimed nation slots"
            min={1}
            max={20}
            step={1}
            value={[form.nationCount]}
            onValueChange={([v]) => v !== undefined && setForm((p) => ({ ...p, nationCount: v }))}
            className="py-2"
          />
        </div>
      )}

      {preview && (
        <div className="bg-fill-3/40 border-separator text-caption text-label-secondary rounded-control flex flex-wrap gap-2 border p-2 tabular-nums">
          <span>{preview.stats.altitudeBands} elevation bands</span>
          <span>·</span>
          <span>{preview.stats.climateZones} climates</span>
          <span>·</span>
          <span>{preview.stats.rivers} rivers</span>
          {preview.stats.nations > 0 && (
            <>
              <span>·</span>
              <span>{preview.stats.nations} nations</span>
            </>
          )}
          <span className="ml-auto">{preview.generationMs} ms</span>
        </div>
      )}

      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={!area || previewing || applyMutation.isPending}
          onClick={handlePreview}
        >
          <Eye className="size-4" aria-hidden />
          {previewing ? "Previewing…" : "Preview"}
        </Button>
        {canEditCoastline ? (
          applyButton
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="flex flex-1">{applyButton}</span>
            </TooltipTrigger>
            <TooltipContent>Requires the Coastline &amp; Terrain power</TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  );
}
