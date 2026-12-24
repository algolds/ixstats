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
const FIT_DURATION = 1500;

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
  const view = globeView(outline, centres, {
    canvas: { width, height },
    padding,
    maxZoom: MAX_FIT_ZOOM,
  });
  if (!view) return;
  // The free area was worked out with north up
  map.flyTo({
    center: [view.lng, view.lat],
    zoom: view.zoom,
    bearing: 0,
    duration: FIT_DURATION,
  });
}

/** How far the open group has come: a failed load shows the nation alone, and the group once its rows arrive. */
type FitStage = "waiting" | "nation" | "done";

/**
 * Brings the open Relations group into view, once for each nation and group and only when its rows are there. A viewer
 * who moves the map first keeps their view.
 */
export function useRelationFit({
  view,
  relations: { loading, error, targets },
  paused,
  political,
  map,
  mapRef,
}: {
  view: CardView | null;
  relations: { loading: boolean; error: boolean; targets: RelationTargets };
  /** An editor has the map. */
  paused: boolean;
  political: Feature[];
  map: MapLibreMap | null;
  mapRef: RefObject<IxWorldMapRef | null>;
}) {
  const isPhone = useIsMobile();
  const fit = useRef<{ key: string | null; stage: FitStage }>({ key: null, stage: "done" });

  useEffect(() => {
    if (!map) return;
    // Any move the fit didn't start is the viewer's. A resize reports one too, but the map isn't moving then.
    const onMove = ({ originalEvent }: { originalEvent?: object }) => {
      if (originalEvent || map.isMoving()) fit.current.stage = "done";
    };
    map.on("movestart", onMove);
    return () => {
      map.off("movestart", onMove);
    };
  }, [map]);

  useEffect(() => {
    const shown = view && visiblePage(view) === "relations" ? view : null;
    const key = shown && `${shown.nation.featureId}:${shown.group}`;
    if (fit.current.key !== key) fit.current = { key, stage: "waiting" };
    if (!shown || loading || paused || !map || !mapRef.current) return;
    const { stage } = fit.current;
    if (stage === "done" || (error && stage === "nation")) return;
    fitGroup(mapRef.current, map, pointsToFit(shown.nation, targets, political), isPhone);
    // After the fit's own move has started
    fit.current.stage = error ? "nation" : "done";
  }, [view, loading, error, targets, paused, political, map, mapRef, isPhone]);
}
