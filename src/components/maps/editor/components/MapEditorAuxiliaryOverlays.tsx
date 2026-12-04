"use client";

import React from "react";
import dynamic from "next/dynamic";
import { EditorDialogs } from "./EditorDialogs";
import { EditorContextMenuWrapper } from "./EditorContextMenuWrapper";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";
import type { EditorContextMenuData } from "../types/editor-state";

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
}

export const MapEditorAuxiliaryOverlays = React.memo(function MapEditorAuxiliaryOverlays({
  state,
  onExit,
  showShortcuts,
  setShowShortcuts,
  contextMenu,
  setContextMenu,
}: MapEditorAuxiliaryOverlaysProps) {
  const { editor, importer } = state;

  return (
    <>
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

      <EditorDialogs {...state} onExit={onExit} submitForApproval={!state.isWorldMode} />

    </>
  );
});
