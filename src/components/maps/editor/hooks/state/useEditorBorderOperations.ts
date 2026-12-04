"use client";

import { useState, useCallback } from "react";
import { notifyFromStore } from "~/hooks/useNotify";
import type { BorderEditorActions, BorderEditorState } from "~/hooks/useBorderEditor";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";
import { api } from "~/trpc/react";
import { invalidateMapViews, notifyFailure, notifySuccess } from "./geo-invalidation";

interface UseEditorBorderOperationsProps {
  borderActions: BorderEditorActions;
  borderState: BorderEditorState;
  mapSelectedCountry: SelectedCountry | null;
  setActiveEditorMode: (mode: "view" | "border_edit") => void;
  refetchValidation: () => void;
  /** Realm map editors save straight to the map; a player's save becomes a request for them to review */
  applyDirectly: boolean;
}

export function useEditorBorderOperations({
  borderActions,
  borderState,
  mapSelectedCountry,
  setActiveEditorMode,
  refetchValidation,
  applyDirectly,
}: UseEditorBorderOperationsProps) {
  const displayName = mapSelectedCountry?.displayName ?? "";
  const [showSplitDialog, setShowSplitDialog] = useState(false);
  const [showMergeDialog, setShowMergeDialog] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showConfirmSaveModal, setShowConfirmSaveModal] = useState(false);
  const [saveReason, setSaveReason] = useState("");

  const utils = api.useUtils();

  const handleExitBorderEdit = useCallback(() => {
    borderActions.reset();
    setActiveEditorMode("view");
  }, [borderActions, setActiveEditorMode]);

  /** Runs a border operation; on success closes its dialog, refreshes the map and returns to view. */
  const runBorderOperation = useCallback(
    async (
      operation: () => Promise<unknown>,
      closeDialog: () => void,
      onError: (err: unknown) => void
    ) => {
      try {
        setIsSubmitting(true);
        await operation();
        closeDialog();
        invalidateMapViews(utils, { list: true });
        void utils.geoEditor.mapHistory.invalidate();
        void utils.geoEditor.mapUndoState.invalidate();
        refetchValidation();
        setActiveEditorMode("view");
      } catch (err) {
        onError(err);
      } finally {
        setIsSubmitting(false);
      }
    },
    [utils, refetchValidation, setActiveEditorMode]
  );

  const handleConfirmBorderSave = useCallback(
    () =>
      runBorderOperation(
        async () => {
          const result = await borderActions.submitEdit(applyDirectly, saveReason);
          if (!result.applied) {
            notifyFromStore(notifySuccess("Sent to your realm's map editors for approval"));
            borderActions.reset();
          }
        },
        () => setShowConfirmSaveModal(false),
        (err) => {
          console.error("Save failed:", err);
          notifyFromStore(
            notifyFailure(
              "Border save failed",
              err instanceof Error ? err.message : "Unknown error"
            )
          );
        }
      ),
    [runBorderOperation, borderActions, saveReason, applyDirectly]
  );

  const enterBorderEdit = useCallback(
    (
      initialMode?: "select" | "vertex_edit" | "split" | "merge" | "trace" | "brush",
      /** The shape to edit when no map shape is selected (the country editor's own nation) */
      featureId?: string
    ) => {
      const target = featureId ?? mapSelectedCountry?.featureId;
      if (!target) return;
      borderActions.loadFeature(target);
      setActiveEditorMode("border_edit");
      if (initialMode) {
        borderActions.setMode(initialMode);
      }
    },
    [mapSelectedCountry, borderActions, setActiveEditorMode]
  );

  const handleSplitConfirm = useCallback(
    (nameA: string, nameB: string) =>
      runBorderOperation(
        () => borderActions.executeSplit(nameA, nameB),
        () => setShowSplitDialog(false),
        (err) => {
          console.error("Split failed:", err);
          notifyFromStore(
            notifyFailure("Split failed", err instanceof Error ? err.message : "Could not split border")
          );
        }
      ),
    [runBorderOperation, borderActions]
  );

  const handleMergeConfirm = useCallback(
    (newName: string) =>
      runBorderOperation(
        () => borderActions.executeMerge(newName),
        () => setShowMergeDialog(false),
        (err) => {
          console.error("Merge failed:", err);
          notifyFromStore(
            notifyFailure("Merge failed", err instanceof Error ? err.message : "Could not merge borders")
          );
        }
      ),
    [runBorderOperation, borderActions]
  );

  const handleBorderToolbarSubmit = useCallback(() => {
    if (borderState.mode === "split" && borderState.splitLine.length >= 2) {
      setShowSplitDialog(true);
    } else if (borderState.mode === "merge" && borderState.mergeTargets.length > 0) {
      setShowMergeDialog(true);
    } else {
      setShowConfirmSaveModal(true);
      setSaveReason("");
    }
  }, [borderState.mode, borderState.splitLine, borderState.mergeTargets]);

  return {
    displayName,
    showSplitDialog,
    setShowSplitDialog,
    showMergeDialog,
    setShowMergeDialog,
    isSubmitting,
    setIsSubmitting,
    showConfirmSaveModal,
    setShowConfirmSaveModal,
    saveReason,
    setSaveReason,
    handleExitBorderEdit,
    handleConfirmBorderSave,
    enterBorderEdit,
    handleSplitConfirm,
    handleMergeConfirm,
    handleBorderToolbarSubmit,
  };
}
