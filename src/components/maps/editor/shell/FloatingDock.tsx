"use client";

import React from "react";
import { FacetMaterial } from "~/components/ui/facet";

/**
 * The one floating bar at the bottom of the map: the active tool's settings, then an unsaved draft's Discard and
 * Save. The map's drawing controls render into it too (through `ref`), so it hides itself whenever it is empty.
 */
export const FloatingDock = React.forwardRef<HTMLDivElement, { children?: React.ReactNode }>(
  function FloatingDock({ children }, ref) {
    return (
      <FacetMaterial
        ref={ref}
        layer="chrome"
        role="toolbar"
        aria-label="Tool options"
        data-editor-dock
        className="facet-chrome-subtle rounded-card pointer-events-auto flex max-w-full flex-wrap items-center gap-3 px-3 py-2 empty:hidden"
      >
        {children}
      </FacetMaterial>
    );
  }
);
