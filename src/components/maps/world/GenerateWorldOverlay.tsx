"use client";

import { useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { ArrowLeft } from "iconoir-react";
import { Button } from "~/components/ui/button";
import { FacetMaterial } from "~/components/ui/facet";
import { StepIndicator } from "~/components/ui/step-indicator";
import { useRealmMapDisplay } from "~/components/maps/core/hooks/useRealmMapDisplay";
import { WorldPanel, type WorldPanelStep } from "~/components/maps/editor/panels/WorldPanel";
import { worldTabAvailable } from "~/components/maps/editor/utils/world-tab";

interface GenerateWorldOverlayProps {
  /** The live map the world is previewed on */
  map: MapLibreMap | null;
  /** Leaves the page (the map is shown again) */
  onExit: () => void;
}

const STEPS: readonly { id: WorldPanelStep; label: string; heading: string }[] = [
  { id: "start", label: "Start", heading: "Start from a preset" },
  { id: "tune", label: "Tune", heading: "Tune the world" },
  { id: "preview", label: "Preview", heading: "Preview and check" },
  { id: "apply", label: "Apply", heading: "Apply it" },
];

const chrome = "facet-chrome-subtle pointer-events-auto";

function DoneButton({ onExit }: { onExit: () => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={onExit}>
      <ArrowLeft aria-hidden />
      Done
    </Button>
  );
}

/**
 * Generate a realm's world as a guided page over the live map: start from a preset, tune it, preview it on the map,
 * then apply it to the realm. Only the realm's map editors get the steps; everyone else is told why.
 */
export function GenerateWorldOverlay({ map, onExit }: GenerateWorldOverlayProps) {
  const display = useRealmMapDisplay();
  const [index, setIndex] = useState(0);
  const current = STEPS[index] ?? STEPS[0];

  const allowed =
    !display ||
    worldTabAvailable({
      isWorldMode: true,
      canEdit: display.canEdit && Boolean(display.mapPowers?.map_generate),
      isIxnay: display.isIxnay,
    });

  if (!allowed) {
    return (
      <div
        data-app="maps"
        className="pointer-events-none absolute inset-0 z-30 flex items-start justify-center p-3"
      >
        <FacetMaterial layer="chrome" className={`${chrome} flex max-w-sm flex-col gap-3 p-4`}>
          <p className="text-footnote">Only the realm&apos;s map editors can generate its world.</p>
          <div>
            <DoneButton onExit={onExit} />
          </div>
        </FacetMaterial>
      </div>
    );
  }

  const last = index === STEPS.length - 1;

  return (
    <div data-app="maps" className="pointer-events-none absolute inset-0 z-30">
      <FacetMaterial
        layer="chrome"
        className={`${chrome} absolute inset-x-3 top-3 flex h-12 items-center gap-3 px-3`}
      >
        <DoneButton onExit={onExit} />
        <h1 className="text-headline shrink-0">Generate world</h1>
        {display && (
          <p className="text-footnote text-label-secondary truncate">{display.realmName}</p>
        )}
        <StepIndicator
          className="ml-auto hidden md:block"
          steps={STEPS.map((s) => ({ id: s.id, label: s.label }))}
          current={index}
          onStepClick={setIndex}
        />
      </FacetMaterial>

      <FacetMaterial
        layer="chrome"
        className={`${chrome} absolute top-18 bottom-3 left-3 flex w-96 flex-col`}
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <h2 className="text-headline px-3 pt-3">{current.heading}</h2>
          <WorldPanel map={map} step={current.id} />
        </div>
        <div className="flex items-center justify-between gap-2 p-3">
          {index > 0 ? (
            <Button variant="ghost" onClick={() => setIndex(index - 1)}>
              Back
            </Button>
          ) : (
            <span />
          )}
          {!last && <Button onClick={() => setIndex(index + 1)}>Next</Button>}
        </div>
      </FacetMaterial>
    </div>
  );
}
