import { useEffect } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { DEM_MAX_ZOOM } from "~/lib/maps/dem";
import { RASTER_TILE_SIZE } from "~/lib/maps/raster-tiles";
import {
  colorReliefRamp,
  HILLSHADE_PAINT,
  TERRAIN_SKY,
  terrainOn,
  type TerrainPrefs,
} from "~/lib/maps/terrain";

/**
 * The colour relief reads the full elevation model; the hillshade and the 3D terrain read its land-only tiles (`land=1`: the sea floor at sea level), each through its own source as MapLibre renders
 * hillshade and terrain best from separate sources.
 */
const DEM_SOURCE = "realm-dem";
const LAND_SOURCE = "realm-dem-land";
const TERRAIN_SOURCE = "realm-dem-terrain";
const SOURCES = [DEM_SOURCE, LAND_SOURCE, TERRAIN_SOURCE] as const;
export const COLOR_RELIEF_LAYER = "realm-color-relief";
export const HILLSHADE_LAYER = "realm-hillshade";
const POLITICAL_FILL = "fill-political";

/** `url` with `land=1` added to its query. */
const landUrl = (url: string) => `${url}${url.includes("?") ? "&" : "?"}land=1`;

/** Layer ids in draw order, preferring MapLibre's lightweight `getLayersOrder()` over full `getStyle()`. */
function getLayerOrder(map: MapLibreMap): string[] {
  if (typeof map.getLayersOrder === "function") return map.getLayersOrder();
  return (map.getStyle()?.layers ?? []).map((l) => l.id);
}

/** True when `id` is already positioned right before `beforeId` (or at the top if `beforeId` is undefined). */
function isAlreadyInPlace(map: MapLibreMap, id: string, beforeId: string | undefined): boolean {
  const order = getLayerOrder(map);
  const idx = order.indexOf(id);
  if (idx < 0) return false;
  if (beforeId === undefined) return idx === order.length - 1;
  return order[idx + 1] === beforeId;
}

/** The layer just above the elevation bands (the colour relief covers them), else just under the political fill. */
function aboveAltitudes(map: MapLibreMap): string | undefined {
  const order = getLayerOrder(map);
  let last = -1;
  for (let i = 0; i < order.length; i++) {
    const id = order[i]!;
    if (id === "fill-altitudes" || id === "stroke-altitudes" || id.startsWith("altitudes-")) {
      last = i;
    }
  }
  const next = last >= 0 ? order[last + 1] : undefined;
  return next === COLOR_RELIEF_LAYER
    ? order[last + 2]
    : (next ?? (map.getLayer(POLITICAL_FILL) ? POLITICAL_FILL : undefined));
}

function dropTerrain(map: MapLibreMap): void {
  if (map.getTerrain()) map.setTerrain(null);
  for (const id of [COLOR_RELIEF_LAYER, HILLSHADE_LAYER]) if (map.getLayer(id)) map.removeLayer(id);
  for (const id of SOURCES) if (map.getSource(id)) map.removeSource(id);
}

/** Point the DEM sources at `url` (and its land-only tiles), rebuilding them when it changed. */
function syncSources(map: MapLibreMap, url: string): void {
  const current = map.getSource(DEM_SOURCE) as { tiles?: string[] } | undefined;
  if (current && current.tiles?.[0] !== url) dropTerrain(map);
  const spec = (tiles: string) => ({
    type: "raster-dem" as const,
    tiles: [tiles],
    tileSize: RASTER_TILE_SIZE,
    maxzoom: DEM_MAX_ZOOM,
    encoding: "terrarium" as const,
  });
  if (!map.getSource(DEM_SOURCE)) map.addSource(DEM_SOURCE, spec(url));
  if (!map.getSource(LAND_SOURCE)) map.addSource(LAND_SOURCE, spec(landUrl(url)));
  if (!map.getSource(TERRAIN_SOURCE)) map.addSource(TERRAIN_SOURCE, spec(landUrl(url)));
}

/** Add `id` (or move it into place only when out of order), or remove it when not shown. */
function syncLayer(
  map: MapLibreMap,
  id: string,
  shown: boolean,
  add: () => void,
  before: () => string | undefined
) {
  if (!shown) {
    if (map.getLayer(id)) map.removeLayer(id);
    return;
  }
  if (map.getLayer(id)) {
    const targetBefore = before();
    if (!isAlreadyInPlace(map, id, targetBefore)) map.moveLayer(id, targetBefore);
  } else {
    add();
  }
}

interface TerrainLayers {
  demUrl: string | null;
  hillshade: boolean;
  colorRelief: boolean;
}

/** The DEM's sources and its colour relief and hillshade layers as asked (all removed without a DEM). */
function syncTerrainLayers(
  map: MapLibreMap,
  { demUrl, hillshade, colorRelief }: TerrainLayers
) {
  try {
    if (!demUrl) {
      dropTerrain(map);
      return;
    }
    syncSources(map, demUrl);
    const ramp = colorReliefRamp();
    const colorReliefLayer = {
      id: COLOR_RELIEF_LAYER,
      type: "color-relief" as const,
      source: DEM_SOURCE,
      paint: { "color-relief-color": ramp },
    };
    syncLayer(
      map,
      COLOR_RELIEF_LAYER,
      colorRelief,
      () => map.addLayer(colorReliefLayer, aboveAltitudes(map)),
      () => aboveAltitudes(map)
    );
    const underPolitical = () => (map.getLayer(POLITICAL_FILL) ? POLITICAL_FILL : undefined);
    const hillshadeLayer = {
      id: HILLSHADE_LAYER,
      type: "hillshade" as const,
      source: LAND_SOURCE,
      paint: HILLSHADE_PAINT,
    };
    syncLayer(
      map,
      HILLSHADE_LAYER,
      hillshade,
      () => map.addLayer(hillshadeLayer, underPolitical()),
      underPolitical
    );
  } catch (err) {
    console.warn("[useRealmTerrain] layers:", err);
  }
}

/** 3D terrain on (at `exaggeration`, with the horizon haze) or off. */
function setTerrain(map: MapLibreMap, terrain: boolean, exaggeration: number): void {
  try {
    const on = map.getTerrain();
    if (terrain && (!on || on.exaggeration !== exaggeration)) {
      map.setTerrain({ source: TERRAIN_SOURCE, exaggeration });
      map.setSky(TERRAIN_SKY);
    } else if (!terrain && on) map.setTerrain(null);
  } catch (err) {
    console.warn("[useRealmTerrain] terrain:", err);
  }
}

export interface RealmTerrainOptions {
  map: MapLibreMap | null;
  isLoaded: boolean;
  /** The DEM tile URL template (absolute), or null when the realm has no elevation model. */
  demUrl: string | null;
  /** Shade the land (the Relief switch). */
  hillshade: boolean;
  /** Colour the land by height (off under a realm's art base map and the Terrain base map). */
  colorRelief: boolean;
  prefs: TerrainPrefs;
  /** A style swap (theme) or new data layers drop or reorder custom layers: sync again after them. */
  theme: unknown;
  styleEpoch?: number;
  layers: unknown;
}

/**
 * The realm's terrain on the world map: GPU hillshade (land only) and colour relief from its DEM, and 3D terrain
 * while the viewer tilts the camera (right-drag or Ctrl-drag, two-finger drag on touch), flat again when they tilt
 * back. Without a DEM nothing is added and the baked relief overlay shows instead.
 */
export function useRealmTerrain({
  map,
  isLoaded,
  demUrl,
  hillshade,
  colorRelief,
  prefs,
  theme,
  styleEpoch = 0,
  layers,
}: RealmTerrainOptions) {
  useEffect(() => {
    if (map && isLoaded) syncTerrainLayers(map, { demUrl, hillshade, colorRelief });
  }, [map, isLoaded, demUrl, hillshade, colorRelief, theme, styleEpoch, layers]);

  const { mode, exaggeration } = prefs;
  useEffect(() => {
    if (!map || !isLoaded || !demUrl) return;
    const frame = () => setTerrain(map, terrainOn(mode, map.getPitch()), exaggeration);
    frame();
    const tilt = mode === "auto";
    if (tilt) map.dragRotate.enable();
    else if (map.getPitch() > 0 || map.getBearing() !== 0)
      map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
    map.on("pitch", frame);
    return () => {
      map.off("pitch", frame);
      if (tilt) map.dragRotate.disable();
    };
  }, [map, isLoaded, demUrl, mode, exaggeration, theme, styleEpoch]);
}
