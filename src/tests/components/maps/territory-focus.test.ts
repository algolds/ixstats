/** With a territory in focus the map's provinces and cities are that nation's, its small cities included. */
import { renderHook } from "@testing-library/react";
import type { Feature } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useWorldMapOverlayFeatures } from "~/components/maps/core/hooks/useWorldMapOverlayFeatures";

const feature = (name: string, countryId: string, population: number): Feature => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [0, 0] },
  properties: { name, countryId, population },
});
const collection = (...features: Feature[]) => ({ type: "FeatureCollection" as const, features });
const overlayFeatures = {
  cities: collection(
    feature("Urceopolis", "urc", 900_000),
    feature("Village", "urc", 500),
    feature("Vilauristre", "bur", 900_000)
  ),
  subdivisions: collection(feature("Province", "urc", 0), feature("Duchy", "bur", 0)),
  pois: collection(),
};

it("limits provinces and cities to the territory, and shows every nation's again without one", () => {
  const drawn: Record<string, string[]> = {};
  const map = {
    getZoom: () => 4,
    on: jest.fn(),
    off: jest.fn(),
    getSource: (id: string) => ({
      setData: (data: { features: Feature[] }) => {
        drawn[id] = data.features.map((f) => f.properties?.name);
      },
    }),
  } as unknown as MapLibreMap;
  const { rerender } = renderHook(
    ({ territoryFocusId }: { territoryFocusId: string | null }) =>
      useWorldMapOverlayFeatures({ map, isLoaded: true, overlayFeatures, territoryFocusId }),
    { initialProps: { territoryFocusId: "urc" as string | null } }
  );
  expect(drawn["source-overlay-cities"]).toEqual(["Urceopolis", "Village"]);
  expect(drawn["source-overlay-subdivisions"]).toEqual(["Province"]);

  rerender({ territoryFocusId: null });
  expect(drawn["source-overlay-cities"]).toEqual(["Urceopolis", "Vilauristre"]);
  expect(drawn["source-overlay-subdivisions"]).toEqual(["Province", "Duchy"]);
});
