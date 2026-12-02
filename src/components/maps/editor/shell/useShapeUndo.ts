"use client";

import { api } from "~/trpc/react";
import { useNotify } from "~/hooks/useNotify";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { invalidateMapViews } from "../hooks/state/geo-invalidation";
import type { MapEditorOverlayReturnState } from "../hooks/useMapEditorOverlayState";

/**
 * Undo for the latest border save: when it is newer than the newest feature edit, Undo reverts it on the server
 * (the same guarded revert History uses). Older saves are reverted from History.
 */
export function useShapeUndo(state: MapEditorOverlayReturnState) {
  const realm = useMapRealm();
  const notify = useNotify();
  const utils = api.useUtils();
  const revert = api.geoEditor.revertMapChange.useMutation({
    onSuccess: () => {
      state.borderActions.clearLastSaved();
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
    },
    onError: (error) => notify.error("Could not undo the border save", error.message),
  });
  const last = state.borderState.lastSaved;
  const { actions, position } = state.editor.history;
  const top = actions[position];
  const shapeIsNewest = !!last && (!top || last.at > top.timestamp);
  return {
    shapeIsNewest,
    busy: revert.isPending,
    undoShape: () => {
      if (last) revert.mutate({ realm, entryId: last.changeId });
    },
  };
}
