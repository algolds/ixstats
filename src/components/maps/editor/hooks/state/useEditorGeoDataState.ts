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
    onError: (err) => notifyFromStore(notifyFailure("Could not link shape", err.message)),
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
    onError: (err) => notifyFromStore(notifyFailure("Could not unlink shape", err.message)),
  });

  const repairLinkageOptions = (title: string) => ({
    onSuccess: () => {
      utils.geoEditor.validateLinkage.invalidate();
      invalidateMapViews(utils, { list: true });
      void utils.geoEditor.mapHistory.invalidate();
      void utils.geoEditor.mapUndoState.invalidate();
      refetchValidation();
      notifyFromStore(notifySuccess(title));
    },
    onError: (err: { message: string }) => notifyFromStore(notifyFailure(`${title} failed`, err.message)),
  });
  const syncMutation = api.geoEditor.repairLinkage.useMutation(
    repairLinkageOptions("Linkages synced")
  );
  const autoMatchMutation = api.geoEditor.repairLinkage.useMutation(
    repairLinkageOptions("Auto-matching complete")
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
      "this map shape";
    const ok = await confirmEditorAction({
      title: "Unlink this shape from its country?",
      description: `The map shape “${label}” will no longer belong to any country until it is linked again.`,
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
