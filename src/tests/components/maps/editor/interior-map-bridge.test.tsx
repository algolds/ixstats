/**
 * The nation tools attach to the shared map, which has usually sent `load` long ago and is still busy with tiles when
 * the editor opens straight from a link: they start then too, and otherwise when the style arrives.
 */
const regionDraw = jest.fn((_props: { isLoaded: boolean }) => ({ drawVertices: [] }));
jest.mock("~/components/maps/editor/hooks/useRegionDraw", () => ({
  useRegionDraw: (props: { isLoaded: boolean }) => regionDraw(props),
}));

import { act, render } from "@testing-library/react";
import { InteriorMapBridge } from "~/components/maps/editor/components/InteriorMapBridge";
import type { MapEditorOverlayReturnState } from "~/components/maps/editor/hooks/useMapEditorOverlayState";
import { mountLayers } from "~/components/maps/editor/hooks/sketch-layers";
import { createFakeMapLibre } from "~/tests/helpers/fake-maplibre";

const STATE = {
  editor: { mode: "select", allFeatures: [], routeWaypoints: [], selectedIds: new Set() },
  activeCountryId: null,
  worldMapLayers: [],
} as object as MapEditorOverlayReturnState;

/** The shared map as MapLibre has it: `isStyleLoaded` is false while any source still loads tiles. */
const sharedMap = (style: { _loaded: boolean }) => {
  const fake = createFakeMapLibre();
  const canvas = document.createElement("canvas");
  Object.assign(fake.map, {
    style,
    isStyleLoaded: () => false,
    getCanvas: () => canvas,
    getCanvasContainer: () => canvas,
    setFilter: jest.fn(),
  });
  return fake;
};
const open = (map: ReturnType<typeof sharedMap>["map"]) =>
  render(
    <InteriorMapBridge
      map={map}
      state={STATE}
      layerVisibility={{}}
      lockedLayers={{}}
      layerOpacity={{}}
    />
  );
const toolsStarted = () => regionDraw.mock.lastCall![0].isLoaded;

describe("the nation tools on the shared map", () => {
  it("start on a map that is past its load but still busy with tiles", () => {
    open(sharedMap({ _loaded: true }).map);
    expect(toolsStarted()).toBe(true);
  });

  it("start when the style arrives, and let go of the map when the editor closes", () => {
    const style = { _loaded: false };
    const { map, emit, handlers } = sharedMap(style);
    const { unmount } = open(map);
    expect(toolsStarted()).toBe(false);
    style._loaded = true;
    act(() => emit("style.load"));
    expect(toolsStarted()).toBe(true);
    unmount();
    expect([...handlers].filter(([, set]) => set.size > 0)).toEqual([]);
  });

  it("show the shape being drawn while tiles still load", () => {
    const { map, layers } = sharedMap({ _loaded: true });
    mountLayers(map, { type: "FeatureCollection", features: [] });
    expect(layers.size).toBeGreaterThan(0);
  });
});
