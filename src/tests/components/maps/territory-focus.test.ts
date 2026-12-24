/** With a territory in focus the map's provinces and cities are that nation's, its small cities included. */
import { renderHook } from "@testing-library/react";
import type { Feature } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import standardStyle from "~/lib/map-styles/standard.json";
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

/** A map holding the city layers of the real style; `reload` puts that style back. */
function fakeMap() {
  const drawn: Record<string, string[]> = {};
  const layers = new Map<string, { minzoom?: number; maxzoom?: number }>();
  const listeners = new Map<string, Set<() => void>>();
  const loadStyle = () => {
    for (const { id, minzoom } of standardStyle.layers) {
      if (id.startsWith("overlay-cities-")) layers.set(id, { minzoom });
    }
  };
  loadStyle();
  const map = {
    getZoom: () => 4,
    on: (type: string, fn: () => void) => {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(fn));
    },
    off: (type: string, fn: () => void) => listeners.get(type)?.delete(fn),
    getLayer: (id: string) => layers.get(id),
    // Like MapLibre's: an absent bound keeps the layer's own
    setLayerZoomRange: (id: string, minzoom?: number | null, maxzoom?: number | null) => {
      const layer = layers.get(id)!;
      layer.minzoom = minzoom ?? layer.minzoom;
      layer.maxzoom = maxzoom ?? layer.maxzoom;
    },
    getSource: (id: string) => ({
      setData: (data: { features: Feature[] }) => {
        drawn[id] = data.features.map((f) => f.properties?.name);
      },
    }),
  } as unknown as MapLibreMap;
  const fireStyleLoad = () => listeners.get("style.load")?.forEach((fn) => fn());
  return {
    map,
    drawn,
    minZooms: () => Object.fromEntries([...layers].map(([id, l]) => [id, l.minzoom])),
    fireStyleLoad,
    reload: () => {
      loadStyle();
      fireStyleLoad();
    },
  };
}

const focus = (map: MapLibreMap, initial: string | null) =>
  renderHook(
    ({ territoryFocusId }: { territoryFocusId: string | null }) =>
      useWorldMapOverlayFeatures({ map, isLoaded: true, overlayFeatures, territoryFocusId }),
    { initialProps: { territoryFocusId: initial } }
  );

it("limits provinces and cities to the territory, and shows every nation's again without one", () => {
  const { map, drawn } = fakeMap();
  const { rerender } = focus(map, "urc");
  expect(drawn["source-overlay-cities"]).toEqual(["Urceopolis", "Village"]);
  expect(drawn["source-overlay-subdivisions"]).toEqual(["Province"]);

  rerender({ territoryFocusId: null });
  expect(drawn["source-overlay-cities"]).toEqual(["Urceopolis", "Vilauristre"]);
  expect(drawn["source-overlay-subdivisions"]).toEqual(["Province", "Duchy"]);
});

describe("the zoom city layers start at", () => {
  const LAYERS = 6;
  const allFrom4 = (zooms: Record<string, number | undefined>) => {
    expect(Object.values(zooms)).toEqual(Array(LAYERS).fill(4));
  };

  it("is 4 while a territory is in focus, and each layer's own again after", () => {
    const { map, minZooms } = fakeMap();
    const own = minZooms();
    expect(own["overlay-cities-minor-circle"]).toBe(7);
    const { rerender, unmount } = focus(map, null);
    expect(minZooms()).toEqual(own);
    rerender({ territoryFocusId: "urc" });
    allFrom4(minZooms());
    rerender({ territoryFocusId: "bur" });
    allFrom4(minZooms());
    rerender({ territoryFocusId: null });
    expect(minZooms()).toEqual(own);
    rerender({ territoryFocusId: "urc" });
    unmount();
    expect(minZooms()).toEqual(own);
  });

  it("is lowered again after a style reload, and still goes back", () => {
    const { map, minZooms, reload, fireStyleLoad } = fakeMap();
    const own = minZooms();
    const { rerender } = focus(map, "urc");
    reload();
    allFrom4(minZooms());
    // A style restored after a lost context comes back already lowered
    fireStyleLoad();
    rerender({ territoryFocusId: null });
    expect(minZooms()).toEqual(own);
    reload();
    expect(minZooms()).toEqual(own);
  });
});
