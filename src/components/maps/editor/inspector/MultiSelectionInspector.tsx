"use client";

import { Button } from "~/components/ui/button";
import { FacetList, FacetListSection, FacetRow } from "~/components/ui/facet-list";
import { Popover, PopoverTrigger } from "~/components/ui/popover";
import { CityTransformationsPopover } from "../toolbars/options/ScatterToolOptions";
import type { MapEditorInstance } from "../types/editor-state";
import { InspectorHeader } from "./InspectorHeader";

const COMBINE = [
  { op: "union", label: "Merge", title: "Merge the selected regions into one" },
  { op: "subtract", label: "Subtract", title: "Take the later regions out of the first" },
  { op: "intersect", label: "Keep overlap", title: "Keep only the ground they share" },
] as const;

interface MultiSelectionInspectorProps {
  editor: MapEditorInstance;
  /** Deletes the selection after a confirmation that names the count */
  onDeleteAll: () => void;
  /** Clears the selection (the header's close control) */
  onClear?: () => void;
}

/** Several features selected: what they are, combining regions, and deleting them all. */
export function MultiSelectionInspector({ editor, onDeleteAll, onClear }: MultiSelectionInspectorProps) {
  const selected = editor.allFeatures.filter((f) => editor.selectedIds.has(f.id));
  const regionCount = selected.filter((f) => f.type === "subdivision").length;
  const cityCount = selected.filter((f) => f.type === "city").length;
  return (
    <div>
      <InspectorHeader title={`${selected.length} selected`} kind="Selection" onClose={onClear} />
      <div className="space-y-3 p-3">
        {regionCount > 1 && (
          <section className="space-y-2">
            <h3 className="text-subhead text-label">Combine regions</h3>
            <div className="flex flex-wrap gap-2">
              {COMBINE.map(({ op, label, title }) => (
                <Button
                  key={op}
                  variant={op === "union" ? "default" : "outline"}
                  size="sm"
                  title={title}
                  disabled={editor.isMutating}
                  onClick={() => void editor.pathfinderOperation(op)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </section>
        )}
        {cityCount > 0 && (
          <section className="space-y-2">
            <h3 className="text-subhead text-label">Cities</h3>
            <div className="flex flex-wrap gap-2">
              {cityCount > 1 && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={editor.isMutating}
                  onClick={() => void editor.mergeSelectedCities()}
                >
                  Merge cities
                </Button>
              )}
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" disabled={editor.isMutating}>
                    Scale or rotate…
                  </Button>
                </PopoverTrigger>
                <CityTransformationsPopover
                  selectedCitiesCount={cityCount}
                  onScalePopulation={(factor) => void editor.scaleSelectedCitiesPopulation(factor)}
                  onRotateCities={(degrees) => void editor.rotateSelectedCities(degrees)}
                />
              </Popover>
            </div>
          </section>
        )}
        <FacetList variant="plain">
          <FacetListSection variant="plain" header="Selection">
            {selected.map((f) => (
              <FacetRow
                key={f.id}
                title={f.name || "Untitled"}
                trailing={f.type === "subdivision" ? "Region" : f.type}
                onClick={() => editor.toggleSelectId(f.id)}
              />
            ))}
          </FacetListSection>
        </FacetList>
        <Button variant="destructive" size="sm" onClick={onDeleteAll} disabled={editor.isMutating}>
          Delete {selected.length}
        </Button>
      </div>
    </div>
  );
}
