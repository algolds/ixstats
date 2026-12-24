import { useEffect } from "react";
import type { ExpressionSpecification, Map as MapLibreMap } from "maplibre-gl";
import type { RelationTargets } from "~/lib/maps/relation-groups";
import { placeSelectionLayers } from "../utils/world-map-hit-testing";

export type RelationHighlight = RelationTargets & { color: string };

const SOURCE = "source-political";
const FILL = "relation-fill";
const OUTLINE = "relation-outline";

const isOneOf = (property: string, ids: string[]): ExpressionSpecification => [
  "in",
  ["get", property],
  ["literal", ids],
];

/** Under the selected nation's own highlight, which lies under the provinces, cities and names. */
function addHighlight(map: MapLibreMap, highlight: string) {
  if (!map.getSource(SOURCE) || map.getLayer(FILL)) return;
  const { countryIds, featureIds, color } = JSON.parse(highlight) as RelationHighlight;
  placeSelectionLayers(map);
  const filter: ExpressionSpecification = [
    "any",
    isOneOf("_countryId", countryIds),
    isOneOf("_id", featureIds),
  ];
  const paint = { "fill-color": color, "fill-opacity": 0.45 };
  map.addLayer({ id: FILL, type: "fill", source: SOURCE, filter, paint }, "selected-country-fill");
  map.addLayer(
    {
      id: OUTLINE,
      type: "line",
      source: SOURCE,
      filter,
      paint: { "line-color": color, "line-width": 2 },
    },
    "selected-country-fill"
  );
}

/** Colours the open Relations group's nations on the map; null leaves nothing behind. */
export function useRelationHighlights({
  map,
  isLoaded,
  highlight,
}: {
  map: MapLibreMap | null;
  isLoaded: boolean;
  /** A `RelationHighlight` as JSON: the same nations are the same value, however often the map's parent renders. */
  highlight: string | null;
}) {
  useEffect(() => {
    if (!map || !isLoaded || !highlight) return;
    const add = () => addHighlight(map, highlight);
    add();
    // A new style comes without them
    map.on("style.load", add);
    return () => {
      map.off("style.load", add);
      for (const id of [FILL, OUTLINE]) if (map.getLayer(id)) map.removeLayer(id);
    };
  }, [map, isLoaded, highlight]);
}
