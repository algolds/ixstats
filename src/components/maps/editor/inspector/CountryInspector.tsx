"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import type { MultiPolygon, Polygon } from "geojson";
import { Button } from "~/components/ui/button";
import type { ToolSlotId, ToolVariant } from "~/lib/maps/editor/tool-slots";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";

const ProvinceGeneratorPanel = dynamic(
  () =>
    import("../components/ProvinceGeneratorPanel").then((m) => m.ProvinceGeneratorPanel),
  { ssr: false }
);
import { StorylinesPanel } from "../panels/StorylinesPanel";
import { WikiScannerPanel } from "../panels/WikiScannerPanel";
import { EmptyInspector } from "./EmptyInspector";
import { InspectorHeader } from "./InspectorHeader";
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
      <InspectorHeader
        title={state.countryInfo?.name ?? "Your nation"}
        kind="Your nation"
        badge={
          typeof area === "number" ? (
            <span className="tabular-nums">{Math.round(area).toLocaleString()} km²</span>
          ) : undefined
        }
      />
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
            map={state.mapInstance}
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
