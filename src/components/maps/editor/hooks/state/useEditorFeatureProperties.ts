"use client";

import { api } from "~/trpc/react";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";
import type { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { notifyFromStore } from "~/hooks/useNotify";
import { invalidateMapViews, notifyFailure } from "./geo-invalidation";

interface Props {
  mapSelectedCountry: SelectedCountry | null;
  realm: ReturnType<typeof useMapRealm>;
  refetchValidation: () => unknown;
}

type ShapeProperties = Record<string, string | number | boolean | null>;

/** The selected shape's stored record, its raw properties, and the mutations that save its fields or make a nation of it. */
export function useEditorFeatureProperties({ mapSelectedCountry, realm, refetchValidation }: Props) {
  const utils = api.useUtils();

  const { data: featureDetails, refetch: refetchFeatureDetails } =
    api.geoEditor.getFeatureDetails.useQuery(
      { featureId: mapSelectedCountry?.featureId ?? "", realm },
      { enabled: !!mapSelectedCountry?.featureId }
    );
  const stored = featureDetails?.properties;
  const parsedProperties =
    stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as ShapeProperties) : null;

  // Saves quietly (the top bar shows the status); only a failure is announced.
  const updatePropertiesMutation = api.geoEditor.updateFeatureProperties.useMutation({
    onSuccess: () => {
      invalidateMapViews(utils, { list: true });
      // A generated slot's nation is renamed with its region: the nation lists and pages read the new name
      void utils.countries.invalidate();
      void utils.realms.getBySlug.invalidate();
      void refetchFeatureDetails();
      refetchValidation();
    },
    onError: (err) => notifyFromStore(notifyFailure("Could not save the shape", err.message)),
  });

  const createCountryFromShapeMutation = api.geoEditor.createCountryFromShape.useMutation({
    onSuccess: () => {
      invalidateMapViews(utils, { list: true });
      refetchValidation();
    },
    onError: (err) => notifyFromStore(notifyFailure("Could not create the nation", err.message)),
  });

  const createCountryFromShapeAction = (name: string) => {
    if (!mapSelectedCountry?.featureId) return;
    createCountryFromShapeMutation.mutate({ featureId: mapSelectedCountry.featureId, name, realm });
  };

  return {
    parsedProperties,
    featureDetails,
    refetchFeatureDetails,
    updatePropertiesMutation,
    createCountryFromShapeAction,
    createCountryFromShapeMutation,
  };
}
