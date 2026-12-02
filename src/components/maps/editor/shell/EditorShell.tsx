"use client";

import type React from "react";
import { useState } from "react";
import { FacetMaterial } from "~/components/ui/facet";
import { Button } from "~/components/ui/button";
import { SidebarExpand } from "iconoir-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "~/components/ui/sheet";
import { cn } from "~/lib/utils/cn";
import { EditorErrorBoundary } from "../utils/editor-overlay-helpers";

/** Full-height tool chrome docked to an edge of the editor. */
const EDGE = "facet-chrome-subtle pointer-events-auto rounded-none shadow-none border-y-0";

interface EditorShellProps {
  topBar: React.ReactNode;
  rail: React.ReactNode;
  outline: React.ReactNode;
  inspector: React.ReactNode;
  /** The floating bar at the bottom of the map (it hides itself when empty) */
  dock: React.ReactNode;
  /** The map's own controls (zoom, rulers) portal into this area */
  viewportRef?: React.RefObject<HTMLDivElement | null>;
  /** The outline column is folded to a strip on wide screens (default: expanded) */
  outlineCollapsed?: boolean;
  /** Folds or unfolds the outline column from its strip or its own Hide button */
  onToggleOutline?: () => void;
  /** Optional quick-open icons (Map, History) shown inside the collapsed outline strip */
  outlineStrip?: React.ReactNode;
}

type PhonePanel = "outline" | "details";

/**
 * The map editor's fixed layout over the live map: top bar, then tool rail, outline, the map, and the inspector.
 * Panels are docked, never moved. On phones the rail becomes a bottom bar, and the outline and
 * inspector open as bottom sheets from it.
 */
export function EditorShell({
  topBar,
  rail,
  outline,
  inspector,
  dock,
  viewportRef,
  outlineCollapsed = false,
  onToggleOutline,
  outlineStrip,
}: EditorShellProps) {
  const [phonePanel, setPhonePanel] = useState<PhonePanel | null>(null);
  const closePhonePanel = (open: boolean) => {
    if (!open) setPhonePanel(null);
  };

  return (
    <div className="pointer-events-none relative z-10 flex h-full w-full flex-col">
      {topBar}
      <div className="flex min-h-0 flex-1">
        <FacetMaterial
          layer="chrome"
          role="toolbar"
          aria-label="Tools"
          aria-orientation="vertical"
          className={cn(
            EDGE,
            "hidden w-12 shrink-0 flex-col items-center gap-1 border-l-0 py-2 sm:flex"
          )}
        >
          {rail}
        </FacetMaterial>
        {outlineCollapsed ? (
          <FacetMaterial
            layer="chrome"
            aria-label="Outline"
            className={cn(
              EDGE,
              "hidden w-12 shrink-0 flex-col items-center gap-1 border-l-0 py-2 sm:flex"
            )}
          >
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Show outline"
              onClick={onToggleOutline}
            >
              <SidebarExpand aria-hidden />
            </Button>
            {outlineStrip}
          </FacetMaterial>
        ) : (
          <FacetMaterial
            layer="chrome"
            aria-label="Outline"
            className={cn(EDGE, "hidden w-72 shrink-0 flex-col border-l-0 sm:flex")}
          >
            <EditorErrorBoundary name="Outline">{outline}</EditorErrorBoundary>
          </FacetMaterial>
        )}
        <div
          ref={viewportRef}
          data-map-container
          className="pointer-events-none relative min-w-0 flex-1"
        >
          <div className="pointer-events-none absolute inset-x-0 bottom-20 z-10 flex justify-center px-4 sm:bottom-4">
            <EditorErrorBoundary name="Dock">{dock}</EditorErrorBoundary>
          </div>
        </div>
        <FacetMaterial
          layer="chrome"
          aria-label="Inspector"
          className={cn(EDGE, "hidden w-80 shrink-0 flex-col border-r-0 sm:flex")}
        >
          <EditorErrorBoundary name="Inspector">{inspector}</EditorErrorBoundary>
        </FacetMaterial>
      </div>
      <FacetMaterial
        layer="chrome"
        aria-label="Phone tools"
        className={cn(
          EDGE,
          "flex shrink-0 flex-row items-center gap-1 border-x-0 border-b-0 px-2 pt-2 pb-[env(safe-area-inset-bottom)] sm:hidden"
        )}
      >
        <div className="flex min-w-0 flex-1 flex-row items-center gap-1 overflow-x-auto">
          {rail}
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="min-h-11 shrink-0"
          onClick={() => setPhonePanel("outline")}
        >
          Outline
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="min-h-11 shrink-0"
          onClick={() => setPhonePanel("details")}
        >
          Details
        </Button>
      </FacetMaterial>
      <Sheet open={phonePanel === "outline"} onOpenChange={closePhonePanel}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Outline</SheetTitle>
          </SheetHeader>
          <EditorErrorBoundary name="Outline">{outline}</EditorErrorBoundary>
        </SheetContent>
      </Sheet>
      <Sheet open={phonePanel === "details"} onOpenChange={closePhonePanel}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Details</SheetTitle>
          </SheetHeader>
          <EditorErrorBoundary name="Inspector">{inspector}</EditorErrorBoundary>
        </SheetContent>
      </Sheet>
    </div>
  );
}
