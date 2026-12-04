"use client";

import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import type { OutputSheetTab } from "./MapOutputSheet";

const MapOutputSheet = dynamic(
  () => import("./MapOutputSheet").then((m) => m.MapOutputSheet),
  { ssr: false }
);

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
    const w = Math.max(-180, Math.min(180, Math.round(b.getWest() * 1000) / 1000));
    const s = Math.max(-90, Math.min(90, Math.round(b.getSouth() * 1000) / 1000));
    const e = Math.max(-180, Math.min(180, Math.round(b.getEast() * 1000) / 1000));
    const n = Math.max(-90, Math.min(90, Math.round(b.getNorth() * 1000) / 1000));
    if (w >= e || s >= n) return null;
    return [w, s, e, n];
  }, [map]);

  const sheet = open ? (
    <MapOutputSheet
      open={open}
      onOpenChange={setOpen}
      initialTab={tab}
      realm={realm}
      canEdit={canEdit}
      selectedNation={selectedNation}
      getCurrentBBox={getCurrentBBox}
    />
  ) : null;

  return { openSheet, sheet };
}
