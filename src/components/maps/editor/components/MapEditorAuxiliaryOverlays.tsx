"use client";

import { Button } from "~/components/ui/button";
import React, { useState } from "react";
import { List } from "iconoir-react";
import dynamic from "next/dynamic";
import { useIsMobile } from "~/hooks/useIsMobile";
import { EditorDialogs } from "./EditorDialogs";
import { EditorContextMenuWrapper } from "./EditorContextMenuWrapper";
import { NationOutline } from "../outline/NationOutline";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import type { EditorContextMenuData } from "../types/editor-state";

const MobileEditorSheet = dynamic(
  () => import("~/components/maps/editor/MobileEditorSheet").then((m) => m.MobileEditorSheet),
  { ssr: false }
);

const KeyboardShortcutSheet = dynamic(
  () =>
    import("~/components/maps/editor/KeyboardShortcutSheet").then((m) => m.KeyboardShortcutSheet),
  { ssr: false }
);

const FloatingImportPanel = dynamic(
  () => import("~/components/maps/editor/province-importer").then((m) => m.FloatingImportPanel),
  { ssr: false }
);

const ProvinceImportWizard = dynamic(
  () => import("~/components/maps/editor/province-importer").then((m) => m.ProvinceImportWizard),
  { ssr: false }
);


interface MapEditorAuxiliaryOverlaysProps {
  state: MapEditorOverlayReturnState;
  onExit: () => void;
  showShortcuts: boolean;
  setShowShortcuts: (show: boolean) => void;
  contextMenu: EditorContextMenuData | null;
  setContextMenu: React.Dispatch<React.SetStateAction<EditorContextMenuData | null>>;
  /** The inspector, shown in the phone sheet */
  inspector: React.ReactNode;
}

export const MapEditorAuxiliaryOverlays = React.memo(function MapEditorAuxiliaryOverlays({
  state,
  onExit,
  showShortcuts,
  setShowShortcuts,
  contextMenu,
  setContextMenu,
  inspector,
}: MapEditorAuxiliaryOverlaysProps) {
  const { editor, importer } = state;



  const isMobile = useIsMobile();
  const [mobileListOpen, setMobileListOpen] = useState(false);

  // On phones the sheet covers most of the map, so placement/drawing tools only open it
  // once there is something to fill in (a placed point, a closed shape, a drawn route).
  const mobileSheetForTool =
    editor.mode.startsWith("edit-") ||
    (editor.mode.startsWith("add-") &&
      (!!editor.pendingCoordinates ||
        !!editor.pendingGeometry ||
        (editor.mode === "add-route" && editor.routeWaypoints.length >= 2)));
  const showMobileSheet =
    isMobile && (mobileSheetForTool || (mobileListOpen && editor.mode === "view"));




  return (
    <>
      {/* Mobile sheet — mounted only on phones so desktop never renders a hidden second
          copy of the properties panel and feature list. */}
      {isMobile && editor.mode === "view" && !mobileListOpen && editor.allFeatures.length > 0 && (
        <Button
          variant="outline"
          size="sm"
          className="facet-chrome-subtle rounded-control pointer-events-auto absolute right-3 bottom-20 z-20 sm:hidden"
          type="button"
          onClick={() => setMobileListOpen(true)}
        >
          <List className="h-4 w-4" />
          Features
        </Button>
      )}

      {showMobileSheet && (
        <div className="sm:hidden">
          <MobileEditorSheet
            key={mobileSheetForTool ? "tool" : "list"}
            onClose={() => {
              setMobileListOpen(false);
              if (mobileSheetForTool) {
                const wasEditing = editor.mode.startsWith("edit-");
                editor.resetForm();
                if (wasEditing) editor.setMode("view");
              }
            }}
            title="Properties"
            isEditMode={mobileSheetForTool}
            featureListContent={
              <NationOutline state={state} filter="" />
            }
          >
            {inspector}
          </MobileEditorSheet>
        </div>
      )}

      <EditorContextMenuWrapper
        contextMenu={contextMenu}
        setContextMenu={setContextMenu}
        editor={editor}
        onDeleteFeature={state.handleDeleteFeature}
        onZoomToFeature={state.zoomToFeature}
      />

      {showShortcuts && <KeyboardShortcutSheet onClose={() => setShowShortcuts(false)} />}

      {editor.mode === "import-provinces" && (
        <FloatingImportPanel
          onClose={() => {
            importer.reset();
            editor.setMode("view");
          }}
        >
          <ProvinceImportWizard
            importer={importer}
            onComplete={() => {
              editor.setMode("view");
              editor.refetchFeatures();
              importer.reset();
            }}
            onCancel={() => {
              importer.reset();
              editor.setMode("view");
            }}
          />
        </FloatingImportPanel>
      )}

      <EditorDialogs {...state} onExit={onExit} />

    </>
  );
});
