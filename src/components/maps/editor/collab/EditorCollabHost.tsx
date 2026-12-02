"use client";

import { useEffect, useState } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useMapRealm } from "~/components/maps/core/MapRealmContext";
import type { MapNote } from "~/lib/maps/map-notes";
import { api } from "~/trpc/react";
import { EditorPresenceBar, SoftLockBanner } from "./EditorPresenceBar";
import { MapNotesSheet } from "./MapNotesSheet";
import { useEditorPresence } from "./useEditorPresence";

const NOTES_SOURCE_ID = "editor-map-notes-source";
const NOTES_LAYER_ID = "editor-map-notes-pins";

interface UseEditorCollabOptions {
  isWorldMode: boolean;
  canEdit: boolean;
  map: MapLibreMap | null | undefined;
  selectedNation: { featureId: string; countryId: string | null; name: string } | null;
  reshaping: boolean;
  onFlyTo: (lng: number, lat: number) => void;
}

/** Reads a semantic CSS token from `:root` for MapLibre WebGL paint properties. */
function cssToken(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** Draws open realm-admin map notes as canvas pin markers on the editor map. */
function useMapNotesCanvasOverlay(
  map: MapLibreMap | null | undefined,
  notes: readonly MapNote[]
) {
  useEffect(() => {
    if (!map) return;
    const pinned = notes.filter((n) => !n.resolvedAt && n.coordinates);
    const data: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: pinned.map((n) => ({
        type: "Feature",
        id: n.id,
        geometry: { type: "Point", coordinates: n.coordinates! },
        properties: { text: n.text, nationName: n.nationName ?? "" },
      })),
    };

    // styledata fires often; the source already holds this data once it is pushed
    let pushed = false;

    const sync = () => {
      if (!map.isStyleLoaded()) return;
      const existing = map.getSource(NOTES_SOURCE_ID) as
        | { setData: (fc: GeoJSON.FeatureCollection) => void }
        | undefined;
      if (existing) {
        if (!pushed) existing.setData(data);
        pushed = true;
        return;
      }
      if (pinned.length === 0) return;
      pushed = true;
      const warningColor = cssToken("--color-warning", "hsl(38 92% 50%)");
      const surfaceColor = cssToken("--color-surface", "#ffffff");
      map.addSource(NOTES_SOURCE_ID, { type: "geojson", data });
      map.addLayer({
        id: NOTES_LAYER_ID,
        type: "circle",
        source: NOTES_SOURCE_ID,
        paint: {
          "circle-radius": 7,
          "circle-color": warningColor,
          "circle-stroke-color": surfaceColor,
          "circle-stroke-width": 2,
        },
      });
    };

    sync();
    map.on("styledata", sync);
    return () => {
      map.off("styledata", sync);
      try {
        if (map.getLayer(NOTES_LAYER_ID)) map.removeLayer(NOTES_LAYER_ID);
        if (map.getSource(NOTES_SOURCE_ID)) map.removeSource(NOTES_SOURCE_ID);
      } catch {
        /* map already tearing down */
      }
    };
  }, [map, notes]);
}

/**
 * Manages Batch 6 (Working together) state for `MapEditorOverlay`:
 * live presence pills, soft-lock reshape banner, active reshapers (for draft creation warning),
 * canvas note markers, and `MapNotesSheet`.
 */
export function useEditorCollab({
  isWorldMode,
  canEdit,
  map,
  selectedNation,
  reshaping,
  onFlyTo,
}: UseEditorCollabOptions) {
  const realm = useMapRealm();
  const [notesOpen, setNotesOpen] = useState(false);

  const presence = useEditorPresence({
    realm,
    featureId: selectedNation?.featureId ?? null,
    countryId: selectedNation?.countryId ?? null,
    nationName: selectedNation?.name ?? null,
    reshaping,
    enabled: true,
  });

  const { data: openNotes = [] } = api.geoEditor.listMapNotes.useQuery(
    { realm, includeResolved: false },
    { enabled: isWorldMode && canEdit }
  );

  useMapNotesCanvasOverlay(isWorldMode && canEdit ? map : null, openNotes);

  const getMapCenter = (): [number, number] | null => {
    const c = map?.getCenter()?.wrap();
    if (!c) return null;
    return [Math.round(c.lng * 1e4) / 1e4, Math.round(c.lat * 1e4) / 1e4];
  };

  const activeLock = presence.reshapeLockFor(
    selectedNation?.featureId ?? null,
    selectedNation?.countryId ?? null
  );

  const presenceBar = <EditorPresenceBar editors={presence.coEditors} />;
  const softLockBanner = <SoftLockBanner locker={activeLock} />;

  const notesSheet =
    isWorldMode && canEdit ? (
      <MapNotesSheet
        open={notesOpen}
        onOpenChange={setNotesOpen}
        realm={realm}
        selectedNation={selectedNation}
        getMapCenter={getMapCenter}
        onFocusNote={(note) => {
          if (note.coordinates) onFlyTo(note.coordinates[0], note.coordinates[1]);
          setNotesOpen(false);
        }}
      />
    ) : null;

  return {
    presenceBar,
    softLockBanner,
    activeLock,
    activeReshapers: presence.activeReshapers,
    openNotes: () => setNotesOpen(true),
    notesSheet,
  };
}
