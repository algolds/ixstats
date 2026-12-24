import { useEffect, useRef, type RefObject } from "react";
import type { Feature } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useIsMobile } from "~/hooks/useIsMobile";
import { boundsOfPoints } from "~/lib/maps/bounds-of-points";
import { visiblePage, type CardView } from "~/lib/maps/country-card-state";
import { isFlatMap } from "~/lib/maps/flat-map-adapter";
import { globeView } from "~/lib/maps/globe-view";
import { freeAreaPadding } from "~/lib/maps/map-card-layout";
import { pointsToFit, type RelationTargets } from "~/lib/maps/relation-groups";
import type { IxWorldMapRef } from "../IxWorldMap";

const MAX_FIT_ZOOM = 6;

function fitGroup(
  camera: IxWorldMapRef,
  map: MapLibreMap,
  { outline, centres }: ReturnType<typeof pointsToFit>,
  isPhone: boolean
) {
  const padding = freeAreaPadding(isPhone);
  if (isFlatMap(map)) {
    const bounds = boundsOfPoints([...outline, ...centres]);
    if (bounds) camera.fitBounds(bounds, padding, MAX_FIT_ZOOM);
    return;
  }
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const view = globeView(outline, centres, { canvas: { width, height }, padding });
  if (!view) return;
  camera.flyTo(view.lng, view.lat, Math.min(view.zoom, MAX_FIT_ZOOM));
}

/**
 * Brings the open Relations group into view, once for each nation and group and only when its rows are there. A viewer
 * who moves the map first keeps their view.
 */
export function useRelationFit({
  view,
  relations: { loading, targets },
  paused,
  political,
  map,
  mapRef,
}: {
  view: CardView | null;
  relations: { loading: boolean; targets: RelationTargets };
  /** An editor has the map. */
  paused: boolean;
  political: Feature[];
  map: MapLibreMap | null;
  mapRef: RefObject<IxWorldMapRef | null>;
}) {
  const isPhone = useIsMobile();
  const fit = useRef<{ key: string | null; done: boolean }>({ key: null, done: true });

  useEffect(() => {
    if (!map) return;
    // Only the viewer's own moves carry the event that caused them
    const onMove = ({ originalEvent }: { originalEvent?: object }) => {
      if (originalEvent) fit.current.done = true;
    };
    map.on("movestart", onMove);
    return () => {
      map.off("movestart", onMove);
    };
  }, [map]);

  useEffect(() => {
    const shown = view && visiblePage(view) === "relations" ? view : null;
    const key = shown && `${shown.nation.featureId}:${shown.group}`;
    if (fit.current.key !== key) fit.current = { key, done: false };
    if (!shown || fit.current.done || loading || paused || !map || !mapRef.current) return;
    fit.current.done = true;
    fitGroup(mapRef.current, map, pointsToFit(shown.nation, targets, political), isPhone);
  }, [view, loading, targets, paused, political, map, mapRef, isPhone]);
}
