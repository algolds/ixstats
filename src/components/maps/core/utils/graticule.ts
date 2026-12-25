import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { IXNAY_PRIME_MERIDIAN_LNG } from "~/lib/maps/map-config";
import type { OceanLabelFeature } from "~/lib/maps/ocean-labels";

const graticuleLine = (id: number, label: string, coordinates: number[][]) => ({
  type: "Feature" as const,
  id,
  properties: { label },
  geometry: { type: "LineString" as const, coordinates },
});

/** Graticule lines (Ixnay's prime meridian only on Ixnay, plus 30° grid when a style enables `showGrid`) and ocean labels. */
export function syncGraticuleAndOceanLabels(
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
