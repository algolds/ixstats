"use client";

import type { RefObject } from "react";
import dynamic from "next/dynamic";
import type { OverlayLoad } from "~/hooks/useMapDataBatched";
import type { useMapPinInfo } from "~/hooks/useMapPinInfo";
import { CountryCard } from "../country-card/CountryCard";
import { FeatureInfoPanel } from "../FeatureInfoPanel";
import type { IxWorldMapRef, MapOverlayFeatures } from "../IxWorldMap";
import type { useMapState } from "../hooks/useMapState";
import { resolveMapInspectorContext } from "./resolve-map-inspector";

const StoryPinModal = dynamic(() => import("../StoryPinModal").then((m) => m.StoryPinModal), {
  ssr: false,
});
const RouteInfoPanel = dynamic(() => import("../RouteInfoPanel").then((m) => m.RouteInfoPanel), {
  ssr: false,
});
const MapPinInfoPanel = dynamic(() => import("../MapPinInfoPanel"), { ssr: false });

type MapState = ReturnType<typeof useMapState>;
type MapPin = ReturnType<typeof useMapPinInfo>;

export interface MapInfoPanelsProps {
  state: MapState;
  pin: MapPin;
  mapRef: RefObject<IxWorldMapRef | null>;
  overlayFeatures?: MapOverlayFeatures;
  overlayLoad: OverlayLoad;
  mappedIds: ReadonlySet<string>;
  countryPanelOpen: boolean;
  featurePanelOpen: boolean;
  userCountryId: string | null;
  isAdmin: boolean;
}

/** The map's unified right inspector (at most one active context) plus the full-story modal. */
export function MapInfoPanels({
  state,
  pin,
  mapRef,
  overlayFeatures,
  overlayLoad,
  mappedIds,
  countryPanelOpen,
  featurePanelOpen,
  userCountryId,
  isAdmin,
}: MapInfoPanelsProps) {
  const { selectedCountry, selectedFeature, storyPinModalId, selectedRouteId } = state;
  const editing = state.isEditing || state.isWorldEditing;
  if (editing) return null;

  const pinOpen = Boolean(pin.isPinToolActive && pin.pinPosition);
  const activeInspector = resolveMapInspectorContext({
    pinOpen,
    routeOpen: Boolean(selectedRouteId),
    featureOpen: Boolean(featurePanelOpen && selectedFeature),
    countryOpen: Boolean(countryPanelOpen && selectedCountry),
  });

  return (
    <>
      {activeInspector === "pin" && pin.pinPosition && (
        <MapPinInfoPanel
          pinPosition={pin.pinPosition}
          clientResult={pin.clientResult}
          serverResult={pin.serverResult}
          isServerLoading={pin.isServerLoading}
          serverError={pin.serverError}
          onClose={pin.clearPin}
        />
      )}

      {/* Not keyed by nation: the card moves focus and steps back between nations itself */}
      {activeInspector === "country" && (
        <CountryCard
          card={state.card}
          dispatch={state.dispatchCard}
          overlayFeatures={overlayFeatures}
          overlayLoad={overlayLoad}
          mappedIds={mappedIds}
          onFlyTo={state.flyToPlace}
          onVisit={state.visitNation}
          onBack={state.goBack}
          onClose={state.handleClosePanel}
          onEditMap={state.handleEditMap}
          onGeographyFilter={state.setGeographyFilter}
        />
      )}

      {activeInspector === "feature" && selectedFeature && (
        <FeatureInfoPanel
          key={`${selectedFeature.featureType}:${selectedFeature.id}`}
          feature={selectedFeature}
          onClose={() => state.setSelectedFeature(null)}
          onOpenStoryModal={(pinId) => {
            state.setStoryPinModalId(pinId);
            state.setSelectedFeature(null);
          }}
        />
      )}

      {activeInspector === "route" && selectedRouteId && (
        <RouteInfoPanel
          key={selectedRouteId}
          routeId={selectedRouteId}
          onClose={() => state.setSelectedRouteId(null)}
          userCountryId={userCountryId}
          isAdmin={isAdmin}
        />
      )}

      {storyPinModalId && (
        <StoryPinModal
          key={storyPinModalId}
          pinId={storyPinModalId}
          onClose={() => state.setStoryPinModalId(null)}
          onFlyTo={(lng, lat) => mapRef.current?.flyTo(lng, lat, 8)}
          onNavigateToPin={state.setStoryPinModalId}
        />
      )}
    </>
  );
}
