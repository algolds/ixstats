"use client";

import { useCallback, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import { MapOutputSheet, type OutputSheetTab } from "./MapOutputSheet";

interface UseEditorOutputOptions {
  map: MapLibreMap | null | undefined;
  canEdit: boolean;
  selectedNation?: { id: string; name: string } | null;
}

/**
 * Manages Batch 4 (Output) UI state for `MapEditorOverlay`:
 * Saved map styles, print-quality exports (PNG/SVG/PDF), and permanent/WikiOS embed URLs.
 */
export function useEditorOutput({ map, canEdit, selectedNation }: UseEditorOutputOptions) {
  const realm = useMapRealm();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<OutputSheetTab>("export");

  const openSheet = useCallback((nextTab: OutputSheetTab) => {
    setTab(nextTab);
    setOpen(true);
  }, []);

  const getCurrentBBox = useCallback((): [number, number, number, number] | null => {
    if (!map) return null;
    const b = map.getBounds();
    return [
      Math.round(b.getWest() * 1000) / 1000,
      Math.round(b.getSouth() * 1000) / 1000,
      Math.round(b.getEast() * 1000) / 1000,
      Math.round(b.getNorth() * 1000) / 1000,
    ];
  }, [map]);

  const sheet = (
    <MapOutputSheet
      open={open}
      onOpenChange={setOpen}
      initialTab={tab}
      realm={realm}
      canEdit={canEdit}
      selectedNation={selectedNation}
      getCurrentBBox={getCurrentBBox}
    />
  );

  return { openSheet, sheet };
}
