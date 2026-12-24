"use client";

/**
 * useMapDataBatched - /maps data: the GeoJSON layers, POIs and capitals, and the zoom-4 detail.
 *
 * Layers: the first-paint ones (CRITICAL_LAYERS: background, political, labels, icecaps) download as packed JSON from
 *   the versioned layer route (`useMapLayerData`), so a repeat load finds them in the browser cache. Cities and
 *   subdivisions follow once the viewer passes zoom 3.
 *
 * Altitudes, rivers and lakes are vector tiles (`~/lib/maps/decorative-tiles`); they are
 *   listed here with no data so their visibility toggles work. Other layers the user switches on
 *   load one request per layer.
 */

import { useState, useEffect, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "~/trpc/react";
import { LAYER_CONFIGS, MAP_LAYER_TYPES, type MapLayerType } from "~/lib/maps/map-config";
import type {
  MapLayerData,
  MapOverlayFeatures,
  CapitalsGeoJson,
} from "~/components/maps/core/IxWorldMap";
import type { FeatureCollection } from "geojson";
import { useDecodedMapLayers, type MapLayerBucket } from "~/hooks/useMapLayerData";
import { useRealmMapVersion } from "~/hooks/useRealmMapVersion";
import { unpackLayers } from "~/lib/maps/geojson-pack";
import { dropStaleOverlayQueries } from "~/lib/maps/stale-map-queries";
import { TILED_LAYERS, isTiledLayer } from "~/lib/maps/decorative-tiles";
import { CRITICAL_LAYERS, LOCKED_LAYERS, MAP_QUERY_OPTIONS } from "./useMapData";

const DEFAULT_VISIBLE: MapLayerType[] = [
  "background",
  "altitudes",
  "political",
  "rivers",
  "lakes",
  "country_labels",
];

const EMPTY_COLLECTION: FeatureCollection = { type: "FeatureCollection", features: [] };

/** Zoom at which cities and subdivisions (drawn from zoom 4) start loading. */
export const DETAIL_FETCH_ZOOM = 3;

/** Server LOD bucket for a zoom level (mirrors `getZoomBucket` in server/modules/maps/layer-lod.ts). */
function getMapZoomBucket(zoom: number | undefined): 0 | 1 | 2 | undefined {
  if (zoom === undefined) return undefined;
  if (zoom < 4) return 0;
  if (zoom < 7) return 1;
  return 2;
}

/** The zoom range data loading cares about: below the zoom-3 detail fetch, up to the zoom-4 overlays,
 * up to the zoom-7 detail bucket, beyond. The map only reports zoom when this changes. */
export function getZoomBand(zoom: number): number {
  return [DETAIL_FETCH_ZOOM, 4, 7].filter((edge) => zoom >= edge).length;
}

/**
 * `data`, or while a moved map version's query has none yet, the realm's previous data: cities and subdivisions
 * stay drawn through an edit instead of blinking off. Never another realm's.
 */
function useKeptForRealm<T>(data: T | undefined, realmId: string | undefined): T | undefined {
  const [kept, setKept] = useState<{ realmId?: string; data?: T }>({});
  const shown = data ?? (kept.realmId === realmId ? kept.data : undefined);
  if (kept.realmId !== realmId || kept.data !== shown) setKept({ realmId, data: shown });
  return shown;
}

/** Both phases in one record, with the tiled layers listed (for visibility) and no data: they draw from vector tiles. */
function mergeWorldMap(
  criticalLayers: Record<string, FeatureCollection> | undefined,
  extraLayers: Record<string, FeatureCollection> | undefined
): Record<string, unknown> | null {
  if (!criticalLayers && !extraLayers) return null;
  const merged: Record<string, unknown> = { ...criticalLayers, ...extraLayers };
  for (const type of TILED_LAYERS) merged[type] = EMPTY_COLLECTION;
  return merged;
}

/** The known layers of the merged record, with their visibility, in draw order. */
function toMapLayers(
  mergedWorldMap: Record<string, unknown>,
  visibleLayers: Set<MapLayerType>
): MapLayerData[] {
  return Object.entries(mergedWorldMap)
    .filter(
      ([type]) =>
        MAP_LAYER_TYPES.includes(type as MapLayerType) && LAYER_CONFIGS[type as MapLayerType]
    )
    .map(([type, data]) => ({
      type: type as MapLayerType,
      data: data as FeatureCollection,
      visible: visibleLayers.has(type as MapLayerType),
    }))
    .sort((a, b) => (LAYER_CONFIGS[a.type]?.zIndex ?? 0) - (LAYER_CONFIGS[b.type]?.zIndex ?? 0));
}

/** Whether the overlay features, cities and subdivisions included, are there yet; `retry` asks again for what failed. */
export interface OverlayLoad {
  loading: boolean;
  error: boolean;
  retry: () => void;
}

/**
 * @param realm realm slug the map shows (`?realm=`); undefined = the viewer's realm
 * @param needsDetail load cities and subdivisions at any zoom
 */
export function useMapDataBatched(
  initialLayers?: MapLayerType[],
  zoom?: number,
  realm?: string,
  needsDetail = false
) {
  const baseKey = (initialLayers ?? DEFAULT_VISIBLE).join(",");
  const baseLayers = useMemo(
    () => new Set<MapLayerType>(initialLayers ?? DEFAULT_VISIBLE),
    [initialLayers]
  );
  const [userOverrides, setUserOverrides] = useState<{
    realm?: string;
    baseKey: string;
    layers: Set<MapLayerType>;
  } | null>(null);
  const visibleLayers =
    userOverrides && userOverrides.realm === realm && userOverrides.baseKey === baseKey
      ? userOverrides.layers
      : baseLayers;

  // Level of detail. The first layers are the server's mid-zoom LOD, which is already the most
  // detail the viewer can show below zoom 7. Requesting a coarser globe bucket after the first
  // zoom, then the mid one again past zoom 4, re-downloaded and re-tiled every layer mid-gesture
  // for no visual gain, so only the detail bucket (zoom >= 7, when the max zoom allows it) gets
  // its own request.
  const bucket: MapLayerBucket = getMapZoomBucket(zoom) === 2 ? 2 : 1;

  // Extra (non-critical) layers the user has switched on this session, e.g. climate or icecaps.
  // Scoped by `realm` so switching realms does not eagerly download the previous realm's extra layers.
  const [extraByRealm, setExtraByRealm] = useState<{ realm?: string; layers: MapLayerType[] }>({
    realm,
    layers: [],
  });
  const requestedExtraLayers = extraByRealm.realm === realm ? extraByRealm.layers : [];
  useEffect(() => {
    const current = extraByRealm.realm === realm ? extraByRealm.layers : [];
    const missing = [...visibleLayers].filter(
      (layer) =>
        !CRITICAL_LAYERS.includes(layer) && !isTiledLayer(layer) && !current.includes(layer)
    );
    if (extraByRealm.realm !== realm || missing.length > 0) {
      setExtraByRealm({ realm, layers: [...current, ...missing] });
    }
  }, [realm, visibleLayers, extraByRealm]);

  // Phase 1: the first-paint layers, from the versioned layer route
  const critical = useDecodedMapLayers({ layers: CRITICAL_LAYERS, realm, bucket });
  // Extra GeoJSON layers switched on this session, one request per layer so turning on a second
  // one fetches only that layer. Tiled layers (altitudes, rivers, lakes) never come here.
  const extra = useDecodedMapLayers({ layers: requestedExtraLayers, realm, bucket: 1 });

  // POIs, capitals, cities and subdivisions, which the layers do not carry, are asked at the realm's map version
  // (the one the layers' URLs name): a moved version is a new query, so they refresh with the layers even when no
  // live-sync event arrives.
  const { mapVersion } = useRealmMapVersion(realm);
  const version = mapVersion?.version;
  const realmId = mapVersion?.realmId;

  // Each version's answers are their own queries: drop the older versions' once the version moves, or they sit in
  // memory for the 2 h gcTime (the kept data below holds what is on screen).
  const queryClient = useQueryClient();
  useEffect(() => {
    if (version !== undefined) dropStaleOverlayQueries(queryClient, realm, version);
  }, [queryClient, realm, version]);

  const markersQuery = api.geoCore.getMapBundleMarkers.useQuery(
    { realm, version },
    { ...MAP_QUERY_OPTIONS, enabled: version !== undefined }
  );
  const markers = useKeptForRealm(markersQuery.data, realmId);

  // Cities and subdivisions draw from zoom 4: fetch them once the viewer first passes zoom 3 in
  // the current realm, so they are there in time and the globe view never downloads them.
  const [detailRealm, setDetailRealm] = useState<{ realm?: string; want: boolean }>({
    realm,
    want: (zoom ?? 0) >= DETAIL_FETCH_ZOOM,
  });
  const wantDetail =
    needsDetail ||
    (detailRealm.realm === realm && detailRealm.want) ||
    (zoom ?? 0) >= DETAIL_FETCH_ZOOM;
  useEffect(() => {
    if (detailRealm.realm !== realm) {
      setDetailRealm({ realm, want: (zoom ?? 0) >= DETAIL_FETCH_ZOOM });
    } else if (!detailRealm.want && (zoom ?? 0) >= DETAIL_FETCH_ZOOM) {
      setDetailRealm({ realm, want: true });
    }
  }, [realm, zoom, detailRealm]);
  const detailQuery = api.geoCore.getMapBundleDetail.useQuery(
    { realm, version },
    { ...MAP_QUERY_OPTIONS, enabled: wantDetail && version !== undefined }
  );
  const detail = useKeptForRealm(detailQuery.data, realmId);

  // Both arrive packed and are decoded once per answer (useDecodedMapLayers), so a visibility toggle never decodes
  // again; merge both phases into a single world map record
  const mergedWorldMap = mergeWorldMap(critical.layers, extra.layers);

  const isLoading = critical.isPending && !mergedWorldMap;

  const mapLayers: MapLayerData[] = mergedWorldMap
    ? toMapLayers(mergedWorldMap, visibleLayers)
    : [];

  // Overlay features: POIs with the markers, cities and subdivisions once the detail arrives
  const markerFeatures = markers?.features;
  const overlayFeatures: MapOverlayFeatures | undefined = markerFeatures
    ? ({
        pois: markerFeatures.pois,
        cities: detail?.cities ?? EMPTY_COLLECTION,
        subdivisions: detail ? unpackLayers({ s: detail.subdivisions }).s! : EMPTY_COLLECTION,
      } as unknown as MapOverlayFeatures)
    : undefined;

  const overlayReady = markers !== undefined && detail !== undefined;
  // The server answers with what it could read, naming what it couldn't
  const isPartial = detail?.failedLoads !== undefined;
  const overlayFailed =
    isPartial || (!overlayReady && (markersQuery.isError || detailQuery.isError));
  const overlayLoad: OverlayLoad = {
    loading: !overlayReady && !overlayFailed,
    error: overlayFailed,
    retry: () => {
      if (markersQuery.isError) void markersQuery.refetch();
      if (detailQuery.isError || isPartial) void detailQuery.refetch();
    },
  };

  // Extract capitals
  const capitalsGeoJson: CapitalsGeoJson | undefined = markers?.capitals
    ? (markers.capitals as unknown as CapitalsGeoJson)
    : undefined;

  const toggleLayer = (layer: MapLayerType) => {
    if (LOCKED_LAYERS.includes(layer)) return;
    setUserOverrides((prev) => {
      const current =
        prev && prev.realm === realm && prev.baseKey === baseKey ? prev.layers : baseLayers;
      const next = new Set(current);
      if (next.has(layer)) {
        next.delete(layer);
      } else {
        next.add(layer);
      }
      return { realm, baseKey, layers: next };
    });
  };

  return {
    mapLayers,
    visibleLayers,
    toggleLayer,
    isLoading,
    error: critical.error,
    overlayFeatures,
    overlayLoad,
    capitalsGeoJson,
  };
}
