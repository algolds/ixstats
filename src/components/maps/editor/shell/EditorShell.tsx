"use client";

import type React from "react";
import { FacetMaterial } from "~/components/ui/facet";
import { cn } from "~/lib/utils/cn";
import { EditorErrorBoundary } from "../utils/editor-overlay-helpers";

/** Full-height tool chrome docked to an edge of the editor. */
const EDGE = "facet-chrome-subtle pointer-events-auto rounded-none shadow-none border-y-0";

interface EditorShellProps {
  topBar: React.ReactNode;
  rail: React.ReactNode;
  outline: React.ReactNode;
  inspector: React.ReactNode;
  /** The floating bar at the bottom of the map; nothing renders when null */
  dock?: React.ReactNode;
  /** The map's own controls (zoom, rulers) portal into this area */
  viewportRef?: React.RefObject<HTMLDivElement | null>;
}

/**
 * The map editor's fixed layout over the live map: top bar, then tool rail, outline, the map, and the inspector.
 * Panels are docked, never moved; on phones the side panels are left to sheets.
 */
export function EditorShell({ topBar, rail, outline, inspector, dock, viewportRef }: EditorShellProps) {
  return (
    <div className="pointer-events-none relative z-10 flex h-full w-full flex-col">
      {topBar}
      <div className="flex min-h-0 flex-1">
        <FacetMaterial
          layer="chrome"
          role="toolbar"
          aria-label="Tools"
          aria-orientation="vertical"
          className={cn(EDGE, "hidden w-12 shrink-0 flex-col items-center gap-1 border-l-0 py-2 sm:flex")}
        >
          {rail}
        </FacetMaterial>
        <FacetMaterial
          layer="chrome"
          aria-label="Outline"
          className={cn(EDGE, "hidden w-72 shrink-0 flex-col border-l-0 sm:flex")}
        >
          <EditorErrorBoundary name="Outline">{outline}</EditorErrorBoundary>
        </FacetMaterial>
        <div ref={viewportRef} data-map-container className="pointer-events-none relative min-w-0 flex-1">
          {dock && (
            <div className="absolute inset-x-0 bottom-4 z-10 flex justify-center px-4">
              <EditorErrorBoundary name="Dock">{dock}</EditorErrorBoundary>
            </div>
          )}
        </div>
        <FacetMaterial
          layer="chrome"
          aria-label="Inspector"
          className={cn(EDGE, "hidden w-80 shrink-0 flex-col border-r-0 sm:flex")}
        >
          <EditorErrorBoundary name="Inspector">{inspector}</EditorErrorBoundary>
        </FacetMaterial>
      </div>
    </div>
  );
}
