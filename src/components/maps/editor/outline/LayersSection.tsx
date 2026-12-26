"use client";

import { Eye, EyeClosed, Lock, LockSlash } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { Slider } from "~/components/ui/slider";
import { ClimateLegendRows } from "~/components/maps/core/ClimateLegend";
import {
  useRealmMapDisplay,
  useRealmRelief,
} from "~/components/maps/core/hooks/useRealmMapDisplay";
import { RELIEF_LAYER_ID } from "~/lib/maps/raster-tiles";
import { buildLayers, isMapSwitchedLayer } from "../utils/layer-rows";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import type { LayerStateRecord } from "../types/editor-state";
import { OutlineSection } from "./OutlineSection";

/** Show, lock and fade each map layer; plus clearing ruler guides when there are any. */
export function LayersSection({ state }: { state: MapEditorOverlayReturnState }) {
  const { layerStates, setLayerStates, editorVisibleLayers, toggleEditorLayer, editor } = state;
  const display = useRealmMapDisplay();
  const relief = useRealmRelief(display);
  const update = (
    id: string,
    patch: (layer: LayerStateRecord | undefined) => Partial<LayerStateRecord>
  ) => setLayerStates((prev) => ({ ...prev, [id]: { ...prev[id]!, ...patch(prev[id]) } }));
  const toggleVisible = (id: string) => {
    if (id === "climate") toggleEditorLayer("climate");
    else if (id === RELIEF_LAYER_ID) relief.toggle();
    else update(id, (layer) => ({ visible: !(layer?.visible ?? true) }));
  };

  return (
    <OutlineSection id="layers" title="Layers" className="border-separator border-t">
      <ul className="max-h-64 space-y-1 overflow-y-auto px-2 pb-3">
        {buildLayers(layerStates, editorVisibleLayers, relief).map((layer) => {
          const Icon = layer.icon;
          const lockable = !isMapSwitchedLayer(layer.id);
          // The Terrain base map draws no climate zones
          const legend = layer.id === "climate" && layer.visible && !relief.terrain && display;
          return (
            <li key={layer.id} className="rounded-row px-2 py-1">
              <div className="flex items-center gap-2">
                <Icon className="text-label-secondary h-4 w-4 shrink-0" aria-hidden />
                <span className="text-callout text-label min-w-0 flex-1 truncate">
                  {layer.name}
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Show ${layer.name}`}
                  aria-pressed={layer.visible}
                  onClick={() => toggleVisible(layer.id)}
                >
                  {layer.visible ? <Eye aria-hidden /> : <EyeClosed aria-hidden />}
                </Button>
                {lockable && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Lock ${layer.name}`}
                    aria-pressed={!!layer.locked}
                    onClick={() => update(layer.id, (l) => ({ locked: !(l?.locked ?? false) }))}
                  >
                    {layer.locked ? <Lock aria-hidden /> : <LockSlash aria-hidden />}
                  </Button>
                )}
              </div>
              {layer.opacity !== undefined && layer.visible && (
                <Slider
                  aria-label={`${layer.name} opacity`}
                  min={0}
                  max={1}
                  step={0.05}
                  value={[layer.opacity]}
                  onValueChange={([v]) =>
                    v !== undefined && update(layer.id, () => ({ opacity: v }))
                  }
                  className="mt-1 py-2 pl-6"
                />
              )}
              {legend && (
                <div className="pl-6">
                  <ClimateLegendRows
                    climateKey={legend.climateKey}
                    climateColors={legend.climateColors}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {editor.guides.length > 0 && (
        <div className="px-4 pb-3">
          <Button variant="outline" size="sm" onClick={() => editor.setGuides([])}>
            Clear ruler guides ({editor.guides.length})
          </Button>
        </div>
      )}
    </OutlineSection>
  );
}
