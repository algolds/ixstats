"use client";

import { useEffect } from "react";
import { api } from "~/trpc/react";
import { useNotify } from "~/hooks/useNotify";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";

type BBox = [number, number, number, number];

interface MapUndoOptions {
  /** When the editor last saved anything (newest of feature and shape saves): a save moves the timeline and ends Redo */
  savedAt: number | null;
  /** Shows the area the step changed */
  onFit: (bbox: BBox) => void;
  /** After a step lands: refresh the editor's own data */
  onStepped: () => void;
}

/**
 * Undo and Redo are History (owner ruling 2026-12-02): Undo reverts the viewer's newest saved edit on the server, the
 * same guarded revert as History's Revert, so it works across sessions; Redo reverts that revert.
 */
export function useMapUndo({ savedAt, onFit, onStepped }: MapUndoOptions) {
  const realm = useMapRealm();
  const notify = useNotify();
  const utils = api.useUtils();
  const { data } = api.geoEditor.mapUndoState.useQuery({ realm });

  useEffect(() => {
    if (!savedAt) return;
    void utils.geoEditor.mapUndoState.invalidate();
    void utils.geoEditor.mapHistory.invalidate();
  }, [savedAt, utils]);

  const step = api.geoEditor.revertMapChange.useMutation({
    onSuccess: async (result) => {
      invalidateMapViews(utils, { list: true });
      onStepped();
      if (result.bbox) onFit(result.bbox);
      // Awaited so the mutation stays pending (and `busy` stays true) until the next target is known
      await Promise.all([utils.geoEditor.mapUndoState.invalidate(), utils.geoEditor.mapHistory.invalidate()]);
    },
  });

  const run = (target: { id: string; summary: string } | null | undefined, verb: "Undo" | "Redo") => {
    if (!target || step.isPending) return;
    step.mutate(
      { realm, entryId: target.id },
      {
        onSuccess: () => notify.success(`${verb === "Undo" ? "Undid" : "Redid"} ${target.summary}`),
        onError: (error) => notify.error(`Could not ${verb.toLowerCase()}`, error.message),
      }
    );
  };

  return {
    undoLabel: data?.undo?.summary,
    redoLabel: data?.redo?.summary,
    busy: step.isPending,
    undo: () => run(data?.undo, "Undo"),
    redo: () => run(data?.redo, "Redo"),
  };
}
