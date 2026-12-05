"use client";

import { useMemo } from "react";
import type { MultiPolygon, Polygon } from "geojson";
import { NavArrowLeft } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import type { EditorFeature } from "~/hooks/map-editor/editor-types";
import { nationAttention, type AttentionItem } from "~/lib/maps/editor/attention";
import { featureSections } from "~/lib/maps/editor/outline-model";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import { AttentionList } from "./AttentionList";
import { OutlineSection } from "./OutlineSection";
import { outlineHoverHandlers, outlineRowId, type OutlineHover } from "./outline-hover";

interface NationOutlineProps {
  state: MapEditorOverlayReturnState;
  filter: string;
  /** World editor: back to the realm's nations; absent in the country editor */
  onBack?: () => void;
  onHover?: OutlineHover;
}

/** The gaps the editor measured (only while "Show gaps" is on), as features the map can zoom to. */
function gapFeatures(
  rawGaps: MapEditorOverlayReturnState["editor"]["gapFeatures"]
): EditorFeature[] {
  return (rawGaps?.features ?? []).map((f, i) => ({
    id: `gap-${i}`,
    type: "gap",
    name: "Gap",
    geometry: f.geometry,
    properties: {},
  }));
}

/** One nation's contents: its own problems, then regions, cities, places, water, routes and labels. */
export function NationOutline({ state, filter, onBack, onHover }: NationOutlineProps) {
  const { editor } = state;
  const gaps = useMemo(() => gapFeatures(editor.gapFeatures), [editor.gapFeatures]);
  const emptyRegions = editor.showGaps ? (editor.emptyRegionsFeatures?.features.length ?? 0) : 0;
  const outline = (editor.countryGeo?.geometry as Polygon | MultiPolygon | undefined) ?? null;
  const attention = useMemo(
    () => nationAttention({ features: editor.allFeatures, outline, gaps }),
    [editor.allFeatures, outline, gaps]
  );
  const subjectById = useMemo(() => {
    const map = new Map<string, EditorFeature>();
    for (const f of editor.allFeatures) map.set(f.id, f);
    for (const g of gaps) map.set(g.id, g);
    return map;
  }, [editor.allFeatures, gaps]);
  const subjectOf = (item: AttentionItem) =>
    item.featureId ? subjectById.get(item.featureId) : undefined;
  const select = (feature: EditorFeature) =>
    feature.type === "gap" ? state.zoomToFeature(feature) : state.handleSelectFeature(feature);

  return (
    <div>
      {onBack && (
        <Button variant="ghost" size="sm" className="mx-2 mt-2" onClick={onBack}>
          <NavArrowLeft aria-hidden />
          All nations
        </Button>
      )}
      <FacetList variant="plain" className="py-2" {...outlineHoverHandlers(onHover)}>
        <AttentionList
          items={attention}
          canSelect={(item) => !!subjectOf(item)}
          onSelect={(item) => {
            const subject = subjectOf(item);
            if (subject) select(subject);
          }}
          footer={
            <div className="flex flex-wrap gap-2">
              <Button variant="link" size="xs" onClick={() => editor.setShowGaps(!editor.showGaps)}>
                {editor.showGaps ? "Hide gaps" : "Check for gaps"}
              </Button>
              {emptyRegions > 0 && (
                <Button variant="link" size="xs" onClick={() => void editor.createCentroidCities()}>
                  Add a city to {emptyRegions} empty regions
                </Button>
              )}
            </div>
          }
        />
        {featureSections(editor.allFeatures, filter).map((section) => (
          <OutlineSection
            key={section.id}
            id={`nation-${section.id}`}
            title={section.label}
            count={section.items.length}
          >
            <FacetListSection variant="plain" aria-label={section.label}>
              {section.items.map((feature) => (
                <FacetRow
                  key={feature.id}
                  id={outlineRowId({ kind: "feature", featureId: feature.id })}
                  title={feature.name || "Untitled"}
                  selected={
                    editor.selectedFeature?.id === feature.id || editor.selectedIds.has(feature.id)
                  }
                  selectionStyle="tint"
                  onClick={() => select(feature)}
                />
              ))}
            </FacetListSection>
          </OutlineSection>
        ))}
        {editor.featuresLoading && (
          <p className="text-label-secondary text-footnote px-4 py-6">Loading the nation's map.</p>
        )}
      </FacetList>
    </div>
  );
}
