"use client";

import React, { createContext, useContext, useState, useRef } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { MapEditorContextType, MapEditorOverlayStateReturnType } from "./types";

const MapEditorContext = createContext<MapEditorContextType | null>(null);

interface MapEditorPluginProviderProps {
  children: React.ReactNode;
  state: MapEditorOverlayStateReturnType;
}

/** Shares the editor state and map with plugins (snapping) through a getter, so the context object stays stable. */
export function MapEditorPluginProvider({ children, state }: MapEditorPluginProviderProps) {
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const stateRef = useRef(state);
  // oxlint-disable-next-line -- latest-value ref read by plugin handlers
  stateRef.current = state;

  const contextValue: MapEditorContextType = {
    get state() {
      return stateRef.current;
    },
    map,
    setMap,
  };

  return <MapEditorContext.Provider value={contextValue}>{children}</MapEditorContext.Provider>;
}

export function useMapEditorContext() {
  const context = useContext(MapEditorContext);
  if (!context) {
    throw new Error("useMapEditorContext must be used within a MapEditorPluginProvider");
  }
  return context;
}
