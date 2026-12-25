import { useEffect } from "react";
import { setFlatMode } from "~/lib/maps/flat-map-adapter";
import type {
  DataDrivenPropertyValueSpecification,
  ExpressionSpecification,
  Map as MapLibreMap,
  GeoJSONSource,
} from "maplibre-gl";
import type { FeatureCollection } from "geojson";
import type { MapLayerData } from "../IxWorldMap";
import type { MapLayerType, ProjectionMode } from "~/lib/maps/map-config";
import {
  LAYER_CONFIGS,
  MAP_SYMBOL_FONTS,
  MAP_LAYER_TYPES,
  IXNAY_PRIME_MERIDIAN_LNG,
} from "~/lib/maps/map-config";
import type { TileSource } from "~/lib/maps/decorative-tiles";
import type { OceanLabelFeature } from "~/lib/maps/ocean-labels";
import { editedStyle } from "~/lib/map-styles/style-edits";
import type { MapStyleFont, RealmMapStyle } from "~/lib/maps/realm-map-styles";
import { applySmoothProjection } from "../utils/projectionTransition";
import { useDecorativeTiles } from "./useDecorativeTiles";
import { COUNTRY_LABEL_OPACITY } from "../utils/map-core-helpers";
import { applyPoliticalBaseFill } from "../../overlays/political-fill";

type LayerConfig = (typeof LAYER_CONFIGS)[MapLayerType];

const NO_OCEAN_LABELS: OceanLabelFeature[] = [];

/**
 * What each map's sources were last given, per layer type. It lives with the map, not the mount: the world map is
 * parked between visits and borrowed again (map-engine), and its sources still hold the data, so a new mount that
 * finds the same data already there pushes nothing.
 */
const loadedData = new WeakMap<MapLibreMap, Map<MapLayerType, FeatureCollection>>();

function loadedDataOf(map: MapLibreMap): Map<MapLayerType, FeatureCollection> {
  let loaded = loadedData.get(map);
  if (!loaded) {
    loaded = new Map();
    loadedData.set(map, loaded);
  }
  return loaded;
}

/** The map's style was put back (map-engine reports it): its sources are empty, so every layer is pushed again. */
export function forgetLoadedLayers(map: MapLibreMap): void {
  loadedData.delete(map);
}

/** Rivers fade in with zoom (thin, faint at globe view). */
const RIVER_LINE_OPACITY: ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["zoom"],
  0,
  0.25,
  2,
  0.35,
  4,
  0.55,
  6,
  0.75,
  8,
  0.9,
];

const lineOpacity = (type: MapLayerType): DataDrivenPropertyValueSpecification<number> =>
  type === "rivers" ? RIVER_LINE_OPACITY : 0.9;

const graticuleLine = (id: number, label: string, coordinates: number[][]) => ({
  type: "Feature" as const,
  id,
  properties: { label },
  geometry: { type: "LineString" as const, coordinates },
});

/** Symbol layer for country names on `source-country-labels` (distance-faded via `_distFade`). */
function addCountryLabelLayer(map: MapLibreMap) {
  map.addLayer({
    id: "country-name-labels",
    type: "symbol",
    source: "source-country-labels",
    // Names faded out by distance still took part in collision, costing placement and hiding
    // visible names; leave them out
    filter: [">", ["coalesce", ["get", "_distFade"], 1], 0],
    layout: {
      "text-field": ["get", "_displayName"],
      "text-font": [...MAP_SYMBOL_FONTS.regular],
      "text-size": ["interpolate", ["linear"], ["zoom"], 1.5, 10, 3, 12, 5, 14],
      "text-allow-overlap": false,
      "text-ignore-placement": false,
      "text-optional": true,
      "text-padding": 2,
      "text-max-width": 8,
    },
    paint: {
      "text-color": "#2c2c2c",
      "text-halo-color": "#ffffff",
      "text-halo-width": 1.8,
      "text-halo-blur": 0.5,
      "text-opacity": COUNTRY_LABEL_OPACITY,
    },
    minzoom: 1.5,
  });
}

const STYLE_DEFAULTS = {
  ocean: "#b3cde0",
  land: "#e8e5da",
  border: "#888888",
  borderWidth: 0.8,
  labelColor: "#2c2c2c",
  capitalLabelColor: "#333333",
  highlightColor: "#f59e0b",
  defaultNationFill: "#e8e5da",
};

/** Maps a saved map style's `labelFont` to the self-hosted/CDN MapLibre glyph stack in `MAP_SYMBOL_FONTS`. */
export function resolveMapStyleFont(font: MapStyleFont | undefined): [string] {
  if (font === "serif" || font === "display") return [...MAP_SYMBOL_FONTS.bold];
  return [...MAP_SYMBOL_FONTS.regular];
}

/**
 * Applies a realm's saved map style (palette colors, border width, label font, and graticule visibility) to live
 * MapLibre paint/layout properties, cleanly reverting to the base style's defaults when `activeStyle` is unset.
 */
export function applyRealmMapStyle(
  map: MapLibreMap,
  activeStyle: RealmMapStyle | null | undefined
): void {
  const palette = activeStyle?.palette;
  const fontStack = activeStyle
    ? resolveMapStyleFont(activeStyle.labelFont)
    : [...MAP_SYMBOL_FONTS.regular];

  if (map.getLayer("ocean-background")) {
    map.setPaintProperty(
      "ocean-background",
      "background-color",
      palette?.ocean ??
        editedStyle("ocean-background", "paint", "background-color", STYLE_DEFAULTS.ocean)
    );
  }
  if (map.getLayer("fill-background")) {
    map.setPaintProperty(
      "fill-background",
      "fill-color",
      palette?.land ?? editedStyle("fill-background", "paint", "fill-color", STYLE_DEFAULTS.land)
    );
  }
  if (map.getLayer("fill-political")) {
    const nationFill = (fallback: string): ExpressionSpecification => [
      "coalesce",
      ["get", "_fillColor"],
      fallback,
    ];
    applyPoliticalBaseFill(
      map,
      palette?.defaultNationFill
        ? nationFill(palette.defaultNationFill)
        : editedStyle(
            "fill-political",
            "paint",
            "fill-color",
            nationFill(STYLE_DEFAULTS.defaultNationFill)
          )
    );
  }
  if (map.getLayer("stroke-political")) {
    map.setPaintProperty(
      "stroke-political",
      "line-color",
      palette?.border ??
        editedStyle("stroke-political", "paint", "line-color", STYLE_DEFAULTS.border)
    );
    map.setPaintProperty(
      "stroke-political",
      "line-width",
      palette?.borderWidth ??
        editedStyle("stroke-political", "paint", "line-width", STYLE_DEFAULTS.borderWidth)
    );
  }
  if (map.getLayer("selected-country-fill")) {
    map.setPaintProperty(
      "selected-country-fill",
      "fill-color",
      palette?.highlightColor ?? STYLE_DEFAULTS.highlightColor
    );
  }
  if (map.getLayer("selected-country-outline")) {
    map.setPaintProperty(
      "selected-country-outline",
      "line-color",
      palette?.highlightColor ?? STYLE_DEFAULTS.highlightColor
    );
  }
  if (map.getLayer("country-name-labels")) {
    map.setPaintProperty(
      "country-name-labels",
      "text-color",
      palette?.labelColor ??
        editedStyle("country-name-labels", "paint", "text-color", STYLE_DEFAULTS.labelColor)
    );
    map.setLayoutProperty("country-name-labels", "text-font", fontStack);
  }
  if (map.getLayer("capitals-label")) {
    map.setPaintProperty(
      "capitals-label",
      "text-color",
      palette?.labelColor ??
        editedStyle("capitals-label", "paint", "text-color", STYLE_DEFAULTS.capitalLabelColor)
    );
    map.setLayoutProperty("capitals-label", "text-font", fontStack);
  }
  if (map.getLayer("graticule-lines")) {
    const showGraticule = activeStyle
      ? activeStyle.showGrid
      : editedStyle("graticule-lines", "layout", "visibility", "visible") === "visible";
    map.setLayoutProperty("graticule-lines", "visibility", showGraticule ? "visible" : "none");
  }
}

/** Graticule lines (Ixnay's prime meridian only on Ixnay, plus 30° grid when a style enables `showGrid`) and ocean labels. */
function syncGraticuleAndOceanLabels(
  map: MapLibreMap,
  oceanLabels: OceanLabelFeature[],
  showPrimeMeridian: boolean,
  showFullGrid = false
) {
  const features = [
    graticuleLine(1, "Equator", [
      [-180, 0],
      [180, 0],
    ]),
    ...(showPrimeMeridian
      ? [
          graticuleLine(2, "Prime Meridian", [
            [IXNAY_PRIME_MERIDIAN_LNG, -90],
            [IXNAY_PRIME_MERIDIAN_LNG, 90],
          ]),
        ]
      : []),
  ];
  if (showFullGrid) {
    let nextId = 10;
    for (const lat of [-60, -30, 30, 60]) {
      features.push(
        graticuleLine(nextId++, `${Math.abs(lat)}°${lat > 0 ? "N" : "S"}`, [
          [-180, lat],
          [180, lat],
        ])
      );
    }
    for (let lng = -150; lng <= 180; lng += 30) {
      features.push(
        graticuleLine(nextId++, `${Math.abs(lng)}°`, [
          [lng, -85],
          [lng, 85],
        ])
      );
    }
  }
  const graticuleData = { type: "FeatureCollection" as const, features };

  const oceanLabelsData = { type: "FeatureCollection" as const, features: oceanLabels };

  const graticuleSource = map.getSource("graticule") as GeoJSONSource | undefined;
  if (graticuleSource) {
    graticuleSource.setData(graticuleData);
  } else {
    map.addSource("graticule", { type: "geojson", data: graticuleData, generateId: true });
    map.addLayer({
      id: "graticule-lines",
      type: "line",
      source: "graticule",
      paint: { "line-color": "rgba(0,0,0,0.12)", "line-width": 0.8, "line-dasharray": [6, 4] },
    });
  }

  // The base style carries the `ocean-labels` layer and its look (src/lib/map-styles/standard.json)
  const oceanSource = map.getSource("source-ocean-labels") as GeoJSONSource | undefined;
  if (oceanSource) {
    oceanSource.setData(oceanLabelsData);
  } else {
    map.addSource("source-ocean-labels", { type: "geojson", data: oceanLabelsData });
  }
}

function addLineLayer(
  map: MapLibreMap,
  layer: MapLayerData,
  config: LayerConfig,
  sourceId: string
) {
  const strokeWidth = config.strokeWidth ?? 1;
  map.addLayer({
    id: `fill-${layer.type}`,
    type: "line",
    source: sourceId,
    paint: {
      "line-color": [
        "coalesce",
        ["get", "fill"],
        config.strokeColor ?? "#5295c4",
      ] as ExpressionSpecification,
      "line-width":
        layer.type === "rivers"
          ? ["interpolate", ["exponential", 1.2], ["zoom"], 0, 0.4, 2, 0.6, 4, 1.0, 6, 1.8, 9, 3.2]
          : ["interpolate", ["linear"], ["zoom"], 0, strokeWidth, 6, strokeWidth * 2],
      "line-opacity": lineOpacity(layer.type),
    },
    layout: {
      "line-cap": "round",
      "line-join": "round",
      visibility: layer.visible ? "visible" : "none",
    },
  });
}

function addSovereigntyLayers(map: MapLibreMap, layer: MapLayerData, sourceId: string) {
  if (!layer.data.features.some((f) => f.properties?._sovereignId)) return;

  if (!map.getLayer("sovereignty-border")) {
    map.addLayer({
      id: "sovereignty-border",
      type: "line",
      source: sourceId,
      filter: ["has", "_sovereignId"],
      paint: {
        "line-color": ["coalesce", ["get", "_fillColor"], "#888"] as ExpressionSpecification,
        "line-width": 2.5,
        "line-dasharray": [4, 2],
        "line-opacity": layer.visible ? 0.7 : 0,
      },
    });
  }

  if (!map.getLayer("sovereignty-labels")) {
    map.addLayer({
      id: "sovereignty-labels",
      type: "symbol",
      source: sourceId,
      filter: ["has", "_sovereignId"],
      layout: {
        "text-field": [
          "concat",
          ["get", "_displayName"],
          "\n",
          ["get", "_relationLabel"],
          " of ",
          ["get", "_sovereignName"],
        ] as ExpressionSpecification,
        "text-size": 9,
        "text-offset": [0, 1.5],
        "text-allow-overlap": false,
      },
      paint: { "text-color": "#6b5b3d", "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
      minzoom: 4,
    });
  }
}

function addFillLayers(
  map: MapLibreMap,
  layer: MapLayerData,
  config: LayerConfig,
  sourceId: string
) {
  const fillColor: ExpressionSpecification | string =
    config.fillColor === "from-property"
      ? (["coalesce", ["get", "_fillColor"], "#e8e5da"] as ExpressionSpecification)
      : typeof config.fillColor === "string"
        ? config.fillColor
        : "#e8e5da";
  map.addLayer({
    id: `fill-${layer.type}`,
    type: "fill",
    source: sourceId,
    paint: {
      "fill-opacity": layer.visible ? config.fillOpacity : 0,
      "fill-color": fillColor,
    },
  });

  if (config.strokeColor) {
    map.addLayer({
      id: `stroke-${layer.type}`,
      type: "line",
      source: sourceId,
      paint: {
        "line-color": config.strokeColor,
        "line-width": config.strokeWidth ?? 1,
        "line-opacity": layer.visible ? 0.8 : 0,
      },
    });
  }

  if (layer.type === "political") addSovereigntyLayers(map, layer, sourceId);
}

/** The opacity the admin's map style gives a layer, else the map's own. */
const editedOpacity = <T>(
  layerId: string,
  property: "fill-opacity" | "line-opacity" | "text-opacity",
  builtIn: T
) => editedStyle(layerId, "paint", property, builtIn);

/** Hover highlight on the political fill: over its resting opacity, or over nothing when the fill gives way (`clear`). */
export const politicalFillOpacity = (clear: boolean): ExpressionSpecification => [
  "case",
  ["boolean", ["feature-state", "hover"], false],
  clear ? 0.35 : 0.6,
  clear ? 0 : editedOpacity("fill-political", "fill-opacity", LAYER_CONFIGS.political.fillOpacity),
];

/** How the map is styled: the standard IxWorld look, a realm's art base map, or the Terrain base map. */
export type MapLook = "standard" | "art" | "terrain";

/** Layers the Terrain base map replaces: its land colour stands in for the land, elevation and climate fills. */
const TERRAIN_REPLACES: ReadonlySet<MapLayerType> = new Set([
  "background",
  "altitudes",
  "climate",
  "biomes",
  "icecaps",
]);

/**
 * The political layer's look. In art mode (a realm's base map art is shown, which carries names and borders of its
 * own) the fill is transparent except under the pointer (`applyPoliticalFill`) and the borders are hidden; the Terrain
 * look keeps the borders and drops the fill the same way, so the land colour and relief show. The selected country
 * keeps its own highlight layer.
 */
function applyPoliticalVisibility(map: MapLibreMap, isVisible: boolean, look: MapLook) {
  const setVisibility = (id: string, visible: boolean) =>
    map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
  for (const id of ["stroke-political", "sovereignty-border"]) {
    if (map.getLayer(id)) setVisibility(id, isVisible && look !== "art");
  }
  if (map.getLayer("stroke-political"))
    map.setPaintProperty(
      "stroke-political",
      "line-opacity",
      editedOpacity("stroke-political", "line-opacity", 0.8)
    );
  if (map.getLayer("sovereignty-border")) {
    map.setPaintProperty(
      "sovereignty-border",
      "line-opacity",
      editedOpacity("sovereignty-border", "line-opacity", 0.7)
    );
  }
  if (map.getLayer("sovereignty-labels")) {
    map.setPaintProperty(
      "sovereignty-labels",
      "text-opacity",
      isVisible ? editedOpacity("sovereignty-labels", "text-opacity", 1) : 0
    );
  }
}

/** Countries outside the filter are dimmed, with their names. */
export type GeographyFilter = { type: "continent" | "region"; value: string } | null;

const filterMatch = ({ type, value }: NonNullable<GeographyFilter>): ExpressionSpecification => [
  "==",
  ["get", type === "continent" ? "_continent" : "_region"],
  value,
];

/**
 * The political fill's opacity, set here only: the filter's dimming, else the look's own. While the World Editor shows
 * climate zones the fill clears, so the zones under it can be read; the Terrain base map draws none.
 */
function applyPoliticalFill(
  map: MapLibreMap,
  layers: MapLayerData[],
  look: MapLook,
  filter: GeographyFilter,
  editorOpen: boolean
) {
  if (!map.getLayer("fill-political")) return;
  const isShown = (type: MapLayerType) => layers.some((l) => l.type === type && l.visible);
  const clear = look !== "standard" || (editorOpen && isShown("climate"));
  const shown: ExpressionSpecification = filter
    ? ["case", filterMatch(filter), 0.6, 0.08]
    : politicalFillOpacity(clear);
  map.setPaintProperty("fill-political", "fill-opacity", isShown("political") ? shown : 0);
}

/** The country names' opacity, dimmed with the fill. */
function applyCountryNames(map: MapLibreMap, politicalVisible: boolean, filter: GeographyFilter) {
  if (!map.getLayer("country-name-labels")) return;
  const shown: ExpressionSpecification = filter
    ? ["case", filterMatch(filter), COUNTRY_LABEL_OPACITY, 0.1]
    : COUNTRY_LABEL_OPACITY;
  map.setPaintProperty("country-name-labels", "text-opacity", politicalVisible ? shown : 0);
}

/**
 * The layer types the World Editor's Layers panel switches itself (`SHARED_WORLD_LAYER_BINDINGS`), left as they are
 * while it is open. The rest, climate zones among them, follow the map's visible layers, which is what the editor's
 * switch for them changes.
 */
const EDITOR_SWITCHED: ReadonlySet<MapLayerType> = new Set([
  "political",
  "rivers",
  "lakes",
  "country_labels",
]);

/**
 * Show/hide every known layer. Hidden layers are switched off with `visibility: none` rather
 * than opacity 0: MapLibre still tiles, builds buckets for and draws a layer at opacity 0, so
 * hidden climate, biomes, ice caps etc. used to cost worker and GPU time on every pan/zoom.
 * The political fill is the exception — it stays queryable (hover/click) at opacity 0.
 */
function applyLayerVisibility(
  map: MapLibreMap,
  layers: MapLayerData[],
  labelsVisible: boolean,
  look: MapLook,
  editorOpen: boolean
) {
  const politicalVisible = layers.some((l) => l.type === "political" && l.visible);
  const setVisibility = (id: string, visible: boolean) =>
    map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");

  for (const type of MAP_LAYER_TYPES) {
    const config = LAYER_CONFIGS[type];
    if (type === "country_labels" || type === "political" || !config) continue;
    if (editorOpen && EDITOR_SWITCHED.has(type)) continue;
    const replaced = look === "terrain" && TERRAIN_REPLACES.has(type);
    const isVisible = !replaced && !!layers.find((l) => l.type === type)?.visible;
    const fillLayerId = `fill-${type}`;
    const strokeLayerId = `stroke-${type}`;

    if (map.getLayer(fillLayerId)) {
      if (config.type === "line" && type !== "altitudes") {
        map.setPaintProperty(
          fillLayerId,
          "line-opacity",
          editedOpacity(fillLayerId, "line-opacity", lineOpacity(type))
        );
      } else {
        const opacity =
          type === "altitudes" && !politicalVisible
            ? 1
            : editedOpacity(fillLayerId, "fill-opacity", config.fillOpacity);
        map.setPaintProperty(fillLayerId, "fill-opacity", opacity);
      }
      setVisibility(fillLayerId, isVisible);
    }

    if (map.getLayer(strokeLayerId)) {
      map.setPaintProperty(
        strokeLayerId,
        "line-opacity",
        editedOpacity(strokeLayerId, "line-opacity", 0.8)
      );
      setVisibility(strokeLayerId, isVisible);
    }
  }
  if (editorOpen) return;
  applyPoliticalVisibility(map, politicalVisible, look);

  if (map.getLayer("country-name-labels")) {
    const labelsLayer = layers.find((l) => l.type === "country_labels");
    setVisibility("country-name-labels", !!labelsLayer?.visible && labelsVisible);
  }
}

/**
 * Synchronizes a single non-tiled GeoJSON layer onto the MapLibre instance.
 * Kept at module scope so React Compiler optimizes `useWorldMapLayers` cleanly without try/catch value blocks.
 */
function syncWorldLayer(
  map: MapLibreMap,
  layer: MapLayerData,
  config: LayerConfig,
  loaded: Map<MapLayerType, FeatureCollection>,
  labelFeaturesRef: React.MutableRefObject<FeatureCollection | null>,
  updateDistanceFade: () => void
): void {
  const sourceId = `source-${layer.type}`;
  if (map.getSource(sourceId)?.type === "vector") return;
  const isLabels = layer.type === "country_labels";
  const targetSource = isLabels ? "source-country-labels" : sourceId;
  const source = map.getSource(targetSource) as GeoJSONSource | undefined;
  const changed = loaded.get(layer.type) !== layer.data;
  if (!changed && isLabels && !labelFeaturesRef.current) {
    labelFeaturesRef.current = layer.data;
  }
  if (!changed && isLabels) {
    // The major nations can arrive after the names did: without this their names stay hidden until the camera moves
    updateDistanceFade();
    return;
  }
  if (!changed && source) return;
  loaded.set(layer.type, layer.data);

  if (isLabels) labelFeaturesRef.current = layer.data;
  if (source) {
    source.setData(layer.data);
  } else {
    map.addSource(targetSource, {
      type: "geojson",
      data: layer.data,
      generateId: true,
      ...(!isLabels && { tolerance: 0, buffer: 256 }),
    });
  }

  if (isLabels) {
    if (!map.getLayer("country-name-labels")) addCountryLabelLayer(map);
    updateDistanceFade();
  } else if (!source && config.type === "line") {
    addLineLayer(map, layer, config, sourceId);
  } else if (!source && config.type === "fill") {
    addFillLayers(map, layer, config, sourceId);
  }
}

interface UseWorldMapLayersProps {
  map: MapLibreMap | null;
  isLoaded: boolean;
  layers: MapLayerData[];
  projectionMode: ProjectionMode;
  updateDistanceFade: () => void;
  labelFeaturesRef: React.MutableRefObject<FeatureCollection | null>;
  /** The ocean-label layer's names: Ixnay's water names on Ixnay, and the realm's own labels. */
  oceanLabels?: OceanLabelFeature[];
  /** Ixnay's prime meridian line; off unless the map shows Ixnay. */
  showPrimeMeridian?: boolean;
  /** The global "Labels" toggle; country names stay hidden while it is off. */
  labelsVisible?: boolean;
  /** The realm and map version whose vector tiles draw the decorative layers; undefined until known. */
  tileSource?: TileSource;
  /** "art": a realm's art base map is shown (political fills and borders give way to the art's); "terrain": the
   * Terrain base map (country fills and the land, elevation and climate fills give way, borders stay). */
  look?: MapLook;
  /** Optional realm saved style whose palette, label font, and graticule setting override the defaults. */
  activeStyle?: RealmMapStyle | null;
  /** The continent or region the map is filtered to. */
  geographyFilter?: GeographyFilter;
  /** True while the World Editor is open: the layers it switches itself (`useSharedWorldLayerSync`) are left to it. */
  worldEditorActive?: boolean;
}

export function useWorldMapLayers({
  map,
  isLoaded,
  layers,
  projectionMode,
  updateDistanceFade,
  labelFeaturesRef,
  oceanLabels = NO_OCEAN_LABELS,
  showPrimeMeridian = false,
  labelsVisible = true,
  tileSource,
  look = "standard",
  activeStyle = null,
  geographyFilter = null,
  worldEditorActive = false,
}: UseWorldMapLayersProps) {
  useEffect(() => {
    if (!map || !isLoaded) return;
    applySmoothProjection(map, projectionMode);
    // "mercator" is the flat mode: Plate Carrée drawn through Mercator (flat-map-adapter.ts)
    void setFlatMode(map, projectionMode === "mercator");
  }, [map, projectionMode, isLoaded]);

  useEffect(() => {
    if (!map || !isLoaded) return;
    const showFullGrid = Boolean(activeStyle?.showGrid);
    try {
      syncGraticuleAndOceanLabels(map, oceanLabels, showPrimeMeridian, showFullGrid);
    } catch (err) {
      console.error("[useWorldMapLayers] Failed to add base components", err);
    }
  }, [map, isLoaded, oceanLabels, showPrimeMeridian, activeStyle?.showGrid]);

  useEffect(() => {
    if (!map || !isLoaded) return;
    const loaded = loadedDataOf(map);

    const sortedLayers = [...layers].sort(
      (a, b) => (LAYER_CONFIGS[a.type]?.zIndex ?? 0) - (LAYER_CONFIGS[b.type]?.zIndex ?? 0)
    );

    for (const layer of sortedLayers) {
      const config = LAYER_CONFIGS[layer.type];
      if (!config) continue;
      try {
        syncWorldLayer(map, layer, config, loaded, labelFeaturesRef, updateDistanceFade);
      } catch (err) {
        console.error("[useWorldMapLayers] Failed to add layer", layer.type, err);
      }
    }

    applyLayerVisibility(map, layers, labelsVisible, look, worldEditorActive);
  }, [
    map,
    isLoaded,
    layers,
    updateDistanceFade,
    labelFeaturesRef,
    labelsVisible,
    look,
    worldEditorActive,
  ]);

  useEffect(() => {
    if (!map || !isLoaded) return;
    applyPoliticalFill(map, layers, look, geographyFilter, worldEditorActive);
  }, [map, isLoaded, layers, look, geographyFilter, worldEditorActive]);

  // An open editor's Layers panel sets the names' opacity: there they are set once, not again on each layer refresh
  const politicalVisible = layers.some((l) => l.type === "political" && l.visible);
  const refreshedLayers = worldEditorActive ? null : layers;
  useEffect(() => {
    if (!map || !isLoaded) return;
    applyCountryNames(map, politicalVisible, geographyFilter);
  }, [map, isLoaded, refreshedLayers, politicalVisible, geographyFilter]);

  useEffect(() => {
    if (!map || !isLoaded) return;
    applyRealmMapStyle(map, activeStyle);
  }, [map, isLoaded, activeStyle, layers]);

  useDecorativeTiles(map, isLoaded, tileSource, projectionMode === "mercator");
}
