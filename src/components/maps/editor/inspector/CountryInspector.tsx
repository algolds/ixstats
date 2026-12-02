"use client";

import { useState } from "react";
import type { MultiPolygon, Polygon } from "geojson";
import { Button } from "~/components/ui/button";
import type { ToolSlotId, ToolVariant } from "~/lib/maps/editor/tool-slots";
import { ProvinceGeneratorPanel } from "../components/ProvinceGeneratorPanel";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import { StorylinesPanel } from "../panels/StorylinesPanel";
import { WikiScannerPanel } from "../panels/WikiScannerPanel";
import { EmptyInspector } from "./EmptyInspector";
import { InspectorSection } from "./InspectorSection";

interface CountryInspectorProps {
  state: MapEditorOverlayReturnState;
  enabled: (slot: ToolSlotId) => boolean;
  onPickTool: (slot: ToolSlotId, variant: ToolVariant) => void;
}

/**
 * The player's own nation in the country editor, with nothing selected: what to do next, its regions, linking its
 * places to wiki articles, and its stories. No linking, sovereignty or slot settings: those are the realm's.
 */
export function CountryInspector({ state, enabled, onPickTool }: CountryInspectorProps) {
  const { editor } = state;
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const countryId = state.activeCountryId;
  const regionCount = editor.allFeatures.filter((f) => f.type === "subdivision").length;
  const area = editor.countryGeo?.areaSqKm;
  const focus = (id: string) => {
    const feature = editor.allFeatures.find((f) => f.id === id);
    if (feature) state.handleSelectFeature(feature);
  };

  return (
    <div className="pb-6">
      <header className="p-3">
        <h2 className="text-headline text-label truncate">{state.countryInfo?.name ?? "Your nation"}</h2>
        {typeof area === "number" && (
          <p className="text-footnote text-label-secondary tabular-nums">{Math.round(area).toLocaleString()} km²</p>
        )}
      </header>
      <EmptyInspector atRealm={false} enabled={enabled} onPick={onPickTool} />
      <InspectorSection title={`Regions · ${regionCount}`}>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setGeneratorOpen((v) => !v)}>
            Generate regions
          </Button>
          <Button variant="ghost" size="sm" onClick={() => editor.setMode("import-provinces")}>
            Import regions…
          </Button>
        </div>
        {generatorOpen && countryId && (
          <ProvinceGeneratorPanel
            countryGeometry={(editor.countryGeo?.geometry as Polygon | MultiPolygon | null) ?? null}
            countryId={countryId}
            onClose={() => setGeneratorOpen(false)}
          />
        )}
      </InspectorSection>
      <InspectorSection title="Wiki links">
        <WikiScannerPanel scanner={state.wikiScanner} onFocusFeature={focus} />
      </InspectorSection>
      {countryId && (
        <InspectorSection title="Stories">
          <StorylinesPanel countryId={countryId} features={editor.allFeatures} onFocusFeature={focus} />
        </InspectorSection>
      )}
    </div>
  );
}
