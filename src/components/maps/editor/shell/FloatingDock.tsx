"use client";

import type React from "react";
import { FacetMaterial } from "~/components/ui/facet";

/**
 * The one floating bar at the bottom of the map: the active tool's settings on the left, an unsaved draft's
 * Discard and Save on the right. Renders nothing when neither side has anything to show.
 */
export function FloatingDock({ left, right }: { left?: React.ReactNode; right?: React.ReactNode }) {
  if (!left && !right) return null;
  return (
    <FacetMaterial
      layer="chrome"
      role="toolbar"
      aria-label="Tool options"
      className="facet-chrome-subtle rounded-card pointer-events-auto flex max-w-full flex-wrap items-center gap-3 px-3 py-2"
    >
      {left && <div className="flex min-w-0 flex-wrap items-center gap-3">{left}</div>}
      {left && right && <div className="bg-separator h-6 w-px shrink-0" aria-hidden />}
      {right && <div className="ml-auto flex items-center gap-2">{right}</div>}
    </FacetMaterial>
  );
}
