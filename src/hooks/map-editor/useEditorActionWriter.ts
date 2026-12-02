"use client";

/**
 * useEditorActionWriter — the map editor's writes against the server: delete by id, create from a snapshot, and
 * apply an update.
 *
 * Updates are *partial* patches (only the keys in `newData` are sent), so a move never renames a city or clears
 * its capital flag. A compound action calls these inside `asChangeGroup` so the server logs its saves as one step.
 */

import type { EditorAction, FeatureType, HistoryData } from "./editor-types";
import { createFeatureOps } from "./feature-ops";
import { useFeatureMutations } from "./feature-mutations";

export function useEditorActionWriter({ countryId }: { countryId?: string }) {
  const mutations = useFeatureMutations();

  const featureOps = (cid: string) => createFeatureOps(mutations, cid);

  const deleteFeatureById = async (featureType: FeatureType, id: string) => {
    if (!countryId) return;
    await featureOps(countryId)[featureType]?.remove(id);
  };

  /** Creates a feature from a snapshot and returns its new id. */
  const recreateFeature = async (
    featureType: FeatureType,
    data: HistoryData
  ): Promise<string | undefined> => {
    if (!countryId) return undefined;
    return featureOps(countryId)[featureType]?.create(data);
  };

  /** Saves an update: only the keys in its `newData` are sent. */
  const applyAction = async (action: EditorAction): Promise<void> => {
    if (!countryId) return;
    await featureOps(countryId)[action.featureType]?.restore(
      action.featureId,
      action.newData,
      action.cascadedUpdates
    );
  };

  return {
    deleteFeatureById,
    recreateFeature,
    applyAction,
  };
}
