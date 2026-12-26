"use client";

import { api } from "~/trpc/react";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { notifyFromStore } from "~/hooks/useNotify";
import { confirmEditorAction } from "~/components/maps/editor/components/EditorConfirmDialog";
import type { PropertiesPanelCountry } from "~/components/maps/editor/types/editor-state";
import { invalidateMapViews, notifyFailure, notifySuccess } from "./geo-invalidation";
import { useEditorFeatureProperties } from "./useEditorFeatureProperties";
import { useEditorSovereigntyState } from "./useEditorSovereigntyState";

interface UseEditorGeoDataStateProps {
  isWorldMode: boolean;
  activeCountryId: string | null;
  setActiveCountryId: (id: string | null) => void;
  mapSelectedCountry: SelectedCountry | null;
  setMapSelectedCountry: (country: SelectedCountry | null) => void;
}

export function useEditorGeoDataState({
  isWorldMode,
  activeCountryId,
  setActiveCountryId,
  mapSelectedCountry,
  setMapSelectedCountry,
}: UseEditorGeoDataStateProps) {
  const utils = api.useUtils();
  // The realm being edited: its features, and its nations to link them to.
  const realm = useMapRealm();

  const { data: featureList } = api.geoCore.listCountries.useQuery(
    { realm },
    { enabled: isWorldMode }
  );

  const { data: selectList } = api.countries.getSelectList.useQuery(
    { limit: 500, realm, excludeDemo: true },
    { enabled: isWorldMode, staleTime: 60_000 }
  );

  const { data: validationData, refetch: refetchValidation } =
    api.geoEditor.validateLinkage.useQuery(
      { realm },
      {
        enabled: isWorldMode,
        staleTime: 10_000,
        retry: false,
      }
    );

  const featureProps = useEditorFeatureProperties({ mapSelectedCountry, realm, refetchValidation });
  const sovereignty = useEditorSovereigntyState({ isWorldMode });

  const assignMutation = api.geoEditor.assignCountryGeometry.useMutation({
    onSuccess: () => {
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      void utils.countries.getSelectList.invalidate();
      refetchValidation();
    },
    onError: (err) => notifyFromStore(notifyFailure("Could not link the shape", err.message)),
  });

  const unlinkMutation = api.geoEditor.unlinkCountryGeometry.useMutation({
    onSuccess: () => {
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      refetchValidation();
      setMapSelectedCountry(null);
      setActiveCountryId(null);
    },
    onError: (err) => notifyFromStore(notifyFailure("Could not unlink the shape", err.message)),
  });

  const repairLinkageOptions = (title: string, failure: string) => ({
    onSuccess: () => {
      utils.geoEditor.validateLinkage.invalidate();
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      refetchValidation();
      notifyFromStore(notifySuccess(title));
    },
    onError: (err: { message: string }) => notifyFromStore(notifyFailure(failure, err.message)),
  });
  const syncMutation = api.geoEditor.repairLinkage.useMutation(
    repairLinkageOptions("Links repaired", "Could not repair the links")
  );
  const autoMatchMutation = api.geoEditor.repairLinkage.useMutation(
    repairLinkageOptions("Shapes matched", "Could not match the shapes")
  );

  const countries: PropertiesPanelCountry[] = (selectList ?? []).map(({ id, name }) => ({
    id,
    name,
  }));

  const selectedCountryName =
    mapSelectedCountry?.displayName ||
    (activeCountryId ? (countries.find((c) => c.id === activeCountryId)?.name ?? "") : "");

  const handleUnlink = async (featureId: string) => {
    const label =
      featureList?.find((f) => f.featureId === featureId)?.displayName ||
      mapSelectedCountry?.displayName ||
      "this shape";
    const ok = await confirmEditorAction({
      title: `Unlink “${label}” from its nation?`,
      confirmLabel: "Unlink",
      destructive: true,
    });
    if (ok) unlinkMutation.mutate({ featureId, realm });
  };

  return {
    ...featureProps,
    ...sovereignty,
    featureList,
    validationData,
    refetchValidation,
    assignMutation,
    unlinkMutation,
    syncMutation,
    autoMatchMutation,
    countries,
    selectedCountryName,
    handleUnlink,
  };
}
