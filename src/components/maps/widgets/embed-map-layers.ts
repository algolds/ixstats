import type {
  FilterSpecification,
  GeoJSONSource,
  Map as MapLibreMap,
  MapLayerMouseEvent,
} from "maplibre-gl";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { getCountryColor, MAP_SYMBOL_FONTS } from "~/lib/maps/map-config";
import { createStarImage } from "~/components/maps/core/utils/map-core-helpers";
import { toCarrierGeoJSON, toCarrierLngLat } from "~/lib/maps/flat-projection";
import type { useCountryMapEmbedState } from "./hooks/useCountryMapEmbedState";

type EmbedState = ReturnType<typeof useCountryMapEmbedState>;

/** Per map, because the state hook returns a new object each render and cannot carry the callback. */
const fitSettledByMap = new WeakMap<MapLibreMap, () => void>();

export function getEmbedFitSettled(map: MapLibreMap): (() => void) | undefined {
  return fitSettledByMap.get(map);
}

/** What the map is built from: all of it arrives with the country's bundle. */
export type EmbedCountry = Pick<
  EmbedState,
  | "geometry"
  | "bbox"
  | "displayName"
  | "featureId"
  | "fillColor"
  | "cities"
  | "capital"
  | "subdivisions"
>;

export interface EmbedLayerOptions {
  state: EmbedCountry;
  showNeighbors: boolean;
  showCities: boolean;
  showSubdivisions: boolean;
  boundsPadding: number;
}

const WORLD_MAP_LAYERS = [
  "fill-background",
  "fill-altitudes",
  "fill-climate",
  "fill-biomes",
  "fill-political",
  "stroke-political",
  "fill-lakes",
  "line-rivers",
  "fill-icecaps",
  "country-name-labels",
  "sovereignty-border",
  "sovereignty-labels",
];

/** Hide the (empty) base world layers; the embed draws its own. */
function hideWorldLayers(map: MapLibreMap) {
  for (const id of WORLD_MAP_LAYERS) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
  }
}

/** A source's features, in Plate Carrée as the flat embed draws them (flat-projection.ts). */
const collection = (features: Feature[]): FeatureCollection =>
  toCarrierGeoJSON({ type: "FeatureCollection", features });

const featureProps = (e: MapLayerMouseEvent) => e.features?.[0]?.properties;

function isTargetCountry(
  f: Feature,
  countryId: string,
  state: Pick<EmbedCountry, "featureId" | "displayName">
) {
  const p = f.properties;
  return (
    p?._countryId === countryId ||
    (!!state.featureId && (p?._id === state.featureId || p?.id === state.featureId)) ||
    (!!state.displayName && p?._displayName === state.displayName)
  );
}

const WORLD_SOURCE = "source-world-political";

/** The grey neighbours' layers, empty until `setEmbedNeighbors` fills them: their data arrives after the country's. */
function addWorldPolitical(map: MapLibreMap, showNeighbors: boolean) {
  map.addSource(WORLD_SOURCE, { type: "geojson", data: collection([]) });
  map.addLayer({
    id: "world-political-fill",
    type: "fill",
    source: WORLD_SOURCE,
    paint: { "fill-color": "#94a3b8", "fill-opacity": 0.2 },
  });
  map.addLayer({
    id: "world-political-stroke",
    type: "line",
    source: WORLD_SOURCE,
    paint: { "line-color": "#64748b", "line-width": 0.5, "line-opacity": 0.4 },
  });
  if (!showNeighbors) return;
  map.addLayer({
    id: "neighbor-labels",
    type: "symbol",
    source: WORLD_SOURCE,
    layout: {
      "text-field": ["coalesce", ["get", "_displayName"], ""] as unknown as string,
      "text-size": 10,
      "text-allow-overlap": false,
      "text-optional": true,
      "text-font": [...MAP_SYMBOL_FONTS.regular],
    },
    paint: {
      "text-color": "#64748b",
      "text-halo-color": "#ffffff",
      "text-halo-width": 1,
      "text-opacity": 0.7,
    },
    minzoom: 3,
  });
}

/** Draws every country but the embed's own in grey, on a map `populateEmbedMap` has set up. */
export function setEmbedNeighbors(
  map: MapLibreMap,
  world: FeatureCollection,
  countryId: string,
  state: Pick<EmbedCountry, "featureId" | "displayName">
) {
  const others = world.features.filter((f) => !isTargetCountry(f, countryId, state));
  map.getSource<GeoJSONSource>(WORLD_SOURCE)?.setData(collection(others));
}

function addSubdivisions(map: MapLibreMap, o: EmbedLayerOptions) {
  const subdivisions = o.state.subdivisions;
  if (!o.showSubdivisions || !subdivisions.length) return;

  const features = subdivisions
    .filter((s) => s.geometry)
    .map((s): Feature => ({
      type: "Feature",
      properties: { name: s.name },
      geometry: s.geometry as Geometry,
    }));
  map.addSource("source-subdivisions", { type: "geojson", data: collection(features) });

  map.addLayer({
    id: "subdivision-stroke",
    type: "line",
    source: "source-subdivisions",
    paint: { "line-color": "#666", "line-width": 0.5, "line-dasharray": [3, 2] },
  });
}

function addCountry(map: MapLibreMap, { state }: EmbedLayerOptions) {
  const color = state.fillColor || (state.featureId ? getCountryColor(state.featureId) : "#c5cae9");
  const feature: Feature = {
    type: "Feature",
    properties: { _fillColor: color },
    geometry: state.geometry as Geometry,
  };
  map.addSource("source-country", { type: "geojson", data: collection([feature]) });
  map.addLayer({
    id: "country-fill",
    type: "fill",
    source: "source-country",
    paint: { "fill-color": color, "fill-opacity": 0.45 },
  });
  map.addLayer({
    id: "country-stroke",
    type: "line",
    source: "source-country",
    paint: { "line-color": "#333", "line-width": 1.5 },
  });
}

/** Sentinel "never" population threshold (Infinity isn't valid in expressions). */
const NEVER = 1e15;

/**
 * Cities reveal relative to the zoom the fitted view settles at, so the default view shows only
 * the national capital regardless of country size; region capitals then cities appear as the
 * user zooms in past that baseline and hide again when zooming back out.
 */
const CITY_REVEAL_TIERS = [
  { delta: 3, popThreshold: 0, regionCapitals: true },
  { delta: 2, popThreshold: 100000, regionCapitals: true },
  { delta: 1, popThreshold: 500000, regionCapitals: true },
];

function bindCityReveal(map: MapLibreMap) {
  let baselineZoom: number | null = null;
  let lastThreshold: number | null = null; // skip rebuilding the filter on every zoom frame

  const update = () => {
    const zoom = map.getZoom();
    // Before the fit settles, treat the current zoom as the baseline → capitals only.
    const delta = zoom - (baselineZoom ?? zoom);
    const tier = CITY_REVEAL_TIERS.find((t) => delta >= t.delta);
    const popThreshold = tier?.popThreshold ?? NEVER;
    if (lastThreshold === popThreshold) return;
    lastThreshold = popThreshold;

    const anyOf: unknown[] = [[">=", ["coalesce", ["get", "population"], 0], popThreshold]];
    if (tier?.regionCapitals) anyOf.push(["==", ["get", "isRegionCapital"], true]);
    if (map.getLayer("city-circles")) {
      map.setFilter("city-circles", [
        "all",
        ["!=", ["get", "isCapital"], true],
        ["any", ...anyOf],
      ] as FilterSpecification);
    }
  };

  map.on("zoom", update);
  update();
  return () => {
    baselineZoom = map.getZoom();
    update();
  };
}

const isCapitalFilter = ["==", ["get", "isCapital"], true] as FilterSpecification;

/** City markers; returns the callback to run once the fitted view has settled. */
function addCities(map: MapLibreMap, o: EmbedLayerOptions): (() => void) | undefined {
  const { state } = o;
  if (!o.showCities) return;

  const features = state.cities.flatMap((city: any): Feature[] => {
    const coords = city.coordinates as [number, number] | null;
    if (!Array.isArray(coords) || coords.length < 2) return [];

    // Only national capitals, region capitals, and cities over 200k population
    const isRegionCapital = !!city.isSubdivisionCapital;
    if (!city.isNationalCapital && !isRegionCapital && (city.population ?? 0) < 200000) return [];

    return [
      {
        type: "Feature",
        properties: {
          _cityId: city.id,
          name: city.name,
          isCapital: city.isNationalCapital,
          isRegionCapital,
          population: city.population,
        },
        geometry: { type: "Point", coordinates: coords },
      },
    ];
  });
  if (features.length === 0) return;

  map.addSource("source-cities", { type: "geojson", data: collection(features) });

  if (state.capital) {
    if (!map.hasImage("capital-star")) {
      map.addImage("capital-star", createStarImage(24, "#d4a017", "#7a5c00"), { sdf: false });
    }
    map.addLayer({
      id: "capital-star",
      type: "symbol",
      source: "source-cities",
      filter: isCapitalFilter,
      layout: {
        "icon-image": "capital-star",
        "icon-size": 0.7,
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
    });
  }

  map.addLayer({
    id: "city-circles",
    type: "circle",
    source: "source-cities",
    filter: ["!=", ["get", "isCapital"], true],
    paint: {
      "circle-radius": 3,
      "circle-color": "#555",
      "circle-stroke-color": "#fff",
      "circle-stroke-width": 1,
    },
  });
  map.addLayer({
    id: "city-labels",
    type: "symbol",
    source: "source-cities",
    filter: isCapitalFilter,
    layout: {
      "text-field": ["get", "name"] as unknown as string,
      "text-size": 11,
      "text-offset": [0, 1.2],
      "text-anchor": "top",
      "text-allow-overlap": false,
      "text-optional": true,
      "text-font": [...MAP_SYMBOL_FONTS.regular],
    },
    paint: { "text-color": "#333", "text-halo-color": "#fff", "text-halo-width": 1.5 },
  });

  const settle = bindCityReveal(map);

  // Show non-capital labels on hover of city markers
  let hoveredCityId: string | null = null;
  map.on("mousemove", "city-circles", (e) => {
    const id = featureProps(e)?._cityId;
    if (!e.features?.length || id === hoveredCityId) return;
    hoveredCityId = id;
    map.getCanvas().style.cursor = "pointer";
    map.setFilter("city-labels", [
      "any",
      isCapitalFilter,
      ["==", ["get", "_cityId"], id],
    ] as FilterSpecification);
  });
  map.on("mouseleave", "city-circles", () => {
    hoveredCityId = null;
    map.getCanvas().style.cursor = "";
    map.setFilter("city-labels", isCapitalFilter);
  });

  return settle;
}

/** Fits the country bbox, adding `insetRight` to the right padding when a panel floats over the map. */
export function fitEmbedToCountry(
  map: MapLibreMap,
  { bbox }: Pick<EmbedCountry, "bbox">,
  padding: number,
  insetRight?: number
): boolean {
  if (!bbox) return false;
  map.fitBounds(
    [toCarrierLngLat(bbox.minLng, bbox.minLat), toCarrierLngLat(bbox.maxLng, bbox.maxLat)],
    {
      padding: {
        top: padding,
        bottom: padding,
        left: padding,
        right: padding + (insetRight ?? 0),
      },
      maxZoom: 10,
      duration: 0,
    }
  );
  return true;
}

/** Draw the embed's own layers onto a freshly loaded map and wire up its interactions. */
export function populateEmbedMap(map: MapLibreMap, o: EmbedLayerOptions): (() => void) | undefined {
  hideWorldLayers(map);

  addWorldPolitical(map, o.showNeighbors);
  addSubdivisions(map, o);
  addCountry(map, o);
  const onFitSettled = addCities(map, o);
  if (onFitSettled) fitSettledByMap.set(map, onFitSettled);
  else fitSettledByMap.delete(map);

  if (fitEmbedToCountry(map, o.state, o.boundsPadding)) {
    map.once("idle", () => onFitSettled?.());
  }

  return onFitSettled;
}

type Nested = number | readonly Nested[];
type Box = [[number, number], [number, number]];

/** The [[minLng, minLat], [maxLng, maxLat]] box around every coordinate of a geometry. */
export function geometryBounds(geometry: Geometry): Box | null {
  let box: Box | null = null;
  const add = (lng: number, lat: number) => {
    box = box
      ? [
          [Math.min(box[0][0], lng), Math.min(box[0][1], lat)],
          [Math.max(box[1][0], lng), Math.max(box[1][1], lat)],
        ]
      : [
          [lng, lat],
          [lng, lat],
        ];
  };
  const visit = (value: Nested): void => {
    if (typeof value === "number") return;
    const [lng, lat] = value;
    if (typeof lng === "number" && typeof lat === "number") add(lng, lat);
    else value.forEach(visit);
  };
  if (geometry.type === "GeometryCollection") {
    for (const part of geometry.geometries) {
      const b = geometryBounds(part);
      if (b) visit(b);
    }
  } else visit(geometry.coordinates);
  return box;
}
