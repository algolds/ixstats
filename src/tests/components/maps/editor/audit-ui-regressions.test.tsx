import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { Polygon } from "geojson";
import { useWorldMapInteractions } from "~/components/maps/core/hooks/useWorldMapInteractions";
import {
  politicalFillOpacity,
  useWorldMapLayers,
  type MapLook,
} from "~/components/maps/core/hooks/useWorldMapLayers";
import type { MapLayerData } from "~/components/maps/core/IxWorldMap";
import { SHARED_WORLD_LAYER_BINDINGS } from "~/components/maps/editor/hooks/useSharedWorldLayerSync";
import { COUNTRY_LABEL_OPACITY } from "~/components/maps/core/utils/map-core-helpers";
import { LAYER_CONFIGS, type MapLayerType } from "~/lib/maps/map-config";
import { collectTraceFeatures, spliceTracedVertices } from "~/lib/maps/border-trace-splice";
import { slotEnabled, variantsFor, type SlotContext } from "~/lib/maps/editor/tool-slots";
import { createFakeMapLibre } from "~/tests/helpers/fake-maplibre";
import { buildEditorOverlayState } from "~/tests/helpers/editor-overlay-state";

const mockUpdateRoute = jest.fn(async (_input: object) => ({}));

jest.mock("~/trpc/react", () => ({
  api: {
    geoEditor: {
      inspectDeleteNationShape: { useQuery: () => ({ data: null }) },
      deleteNationShape: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      updateFeatureProperties: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      getFeatureDetails: { useQuery: () => ({ data: null }) },
      getNationIdentity: { useQuery: () => ({ data: null }) },
      syncNationIdentity: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
    },
    realms: {
      map: {
        worldSlot: { useQuery: () => ({ data: null }) },
        setSlotClaimable: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
        deleteSlot: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      },
    },
    countryGeo: {
      sampleTerrainAt: { useQuery: () => ({ data: null }) },
    },
    geoWiki: {
      wikiSources: { useQuery: () => ({ data: [] }) },
      parseWikiInfobox: { useQuery: () => ({ data: null }) },
      searchWikiPages: { useQuery: () => ({ data: { results: [] } }) },
    },
    wikios: {
      iiwikiAvailability: { useQuery: () => ({ data: { available: false } }) },
    },
    transport: {
      updateRoute: {
        useMutation: () => ({ mutateAsync: mockUpdateRoute, mutate: jest.fn(), isPending: false }),
      },
    },
    geoFeatures: {
      updateCity: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      updatePOI: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      updateStoryPin: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      updateMapLabel: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      updateSubdivision: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      updatePeak: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      updateNamedRiver: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      updateNamedLake: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
    },
    useUtils: () => ({
      countryGeo: {
        sampleTerrainAt: { useQuery: () => ({ data: null }) },
      },
      geoWiki: {
        wikiSources: { useQuery: () => ({ data: [] }) },
        parseWikiInfobox: { useQuery: () => ({ data: null }) },
        searchWikiPages: { useQuery: () => ({ data: { results: [] } }) },
      },
      wikios: {
        iiwikiAvailability: { useQuery: () => ({ data: { available: false } }) },
      },
      transport: {
        getCountryRoutes: { invalidate: jest.fn() },
        getAllRoutesGeoJSON: { invalidate: jest.fn() },
      },
    }),
  },
}));

jest.mock("~/components/maps/core/MapRealmContext", () => ({
  useMapRealm: () => "eurth",
}));

jest.mock("~/hooks/useNotify", () => ({
  useNotify: () => ({ success: jest.fn(), error: jest.fn(), info: jest.fn() }),
}));

import { InspectorPanel } from "~/components/maps/editor/inspector/InspectorPanel";

describe("World Editor UI & rendering audit regressions", () => {
  it("collectTraceFeatures filters visible rivers/lakes and spliceTracedVertices splices O(N+K) in order", () => {
    const layers = [
      {
        type: "rivers",
        data: {
          features: [
            {
              geometry: {
                type: "LineString" as const,
                coordinates: [
                  [0, 0],
                  [1, 0],
                ],
              },
            },
          ],
        },
      },
      {
        type: "lakes",
        data: {
          features: [
            {
              geometry: {
                type: "LineString" as const,
                coordinates: [
                  [2, 2],
                  [3, 2],
                ],
              },
            },
          ],
        },
      },
    ];
    expect(collectTraceFeatures(layers, new Set(["rivers"]))).toHaveLength(1);
    expect(collectTraceFeatures(layers, new Set(["rivers", "lakes"]))).toHaveLength(2);

    const square: Polygon = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
          [0, 0],
        ],
      ],
    };
    const spliced = spliceTracedVertices(
      square,
      [5, 0],
      [
        [3, 0.5],
        [5, 1],
        [7, 0.5],
      ]
    );
    expect(spliced?.type).toBe("Polygon");
    const ring = (spliced as Polygon).coordinates[0]!;
    expect(ring).toEqual([
      [0, 0],
      [3, 0.5],
      [5, 1],
      [7, 0.5],
      [10, 0],
      [10, 10],
      [0, 10],
      [0, 0],
    ]);
  });

  it("InspectorPanel dispatches submitEditStoryPin (not submitEditPOI) when editing a StoryPin", () => {
    const submitEditStoryPin = jest.fn();
    const submitEditPOI = jest.fn();
    const state = buildEditorOverlayState({
      editor: {
        mode: "edit-poi",
        selectedFeature: {
          id: "sp_1",
          type: "storyPin",
          name: "Battle of Valen",
          coordinates: [10, 20],
          properties: { description: "Historic turning point", category: "battle" },
        },
        storyPinForm: {
          title: "Battle of Valen",
          content: "Historic turning point",
          contentFormat: "plain",
          category: "battle",
          importance: 1,
          eraLabel: "First Age",
          ixTimeYear: 1942,
          wikiPageTitle: "",
        },
        submitEditStoryPin,
        submitEditPOI,
      },
    });

    render(
      <InspectorPanel
        state={state}
        labelFocus={null}
        labelsRealm={null}
        onLabelFocus={jest.fn()}
        map={null}
        mapCentre={() => null}
        enabled={() => true}
        onPickTool={jest.fn()}
        onEditShape={jest.fn()}
        onFlyTo={jest.fn()}
      />
    );
    const titleInput = screen.getByDisplayValue("Battle of Valen");
    fireEvent.change(titleInput, { target: { value: "Siege of Valen" } });
    fireEvent.blur(titleInput);

    expect(submitEditStoryPin).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Siege of Valen" })
    );
    expect(submitEditPOI).not.toHaveBeenCalled();
  });

  function renderSelected(editor: object) {
    render(
      <InspectorPanel
        state={buildEditorOverlayState({ activeCountryId: "c1", editor })}
        labelFocus={null}
        labelsRealm={null}
        onLabelFocus={jest.fn()}
        map={null}
        mapCentre={() => null}
        enabled={() => true}
        onPickTool={jest.fn()}
        onEditShape={jest.fn()}
        onFlyTo={jest.fn()}
      />
    );
  }

  it.each([
    ["42", 42],
    ["", null],
  ])("saves a lake's depth of %p", (typed, saved) => {
    const submitEditLake = jest.fn();
    renderSelected({
      mode: "edit-lake",
      selectedFeature: { id: "l1", type: "lake", name: "Mere", properties: { maxDepthM: 10 } },
      submitEditLake,
    });
    const depth = screen.getByLabelText("Max depth (m)");
    fireEvent.change(depth, { target: { value: typed } });
    fireEvent.blur(depth);
    expect(submitEditLake).toHaveBeenCalledWith({ name: undefined, maxDepthM: saved });
  });

  it("saves a route's speed once, when the field is left", () => {
    renderSelected({
      mode: "view",
      selectedFeature: {
        id: "r1",
        type: "route",
        name: "Coast road",
        properties: { routeType: "road", speedKmh: 60, lengthKm: 100 },
      },
      setSelectedFeature: jest.fn(),
    });
    const speed = screen.getByLabelText("Speed (km/h)");
    fireEvent.change(speed, { target: { value: "8" } });
    fireEvent.change(speed, { target: { value: "85" } });
    expect(mockUpdateRoute).not.toHaveBeenCalled();
    fireEvent.blur(speed);
    expect(mockUpdateRoute).toHaveBeenCalledTimes(1);
    expect(mockUpdateRoute).toHaveBeenCalledWith(expect.objectContaining({ id: "r1", speedKmh: 85 }));
  });

  it("scopes the World Mode tool rail when no nation is active", () => {
    const worldCtx: SlotContext = {
      selectionKind: "nation",
      hasNation: false,
      canLabel: true,
      isPhone: false,
      isCountryEditor: false,
    };
    expect(slotEnabled("select", worldCtx)).toBe(true);
    expect(slotEnabled("shape", worldCtx)).toBe(true);
    expect(slotEnabled("place", worldCtx)).toBe(true);
    expect(slotEnabled("region", worldCtx)).toBe(false);
    expect(slotEnabled("water", worldCtx)).toBe(false);

    expect(variantsFor("place", "nation", false, false).map((v) => v.id)).toEqual(["label"]);
    expect(variantsFor("shape", "nation", false, false).map((v) => v.id)).toEqual([
      "reshape",
      "split",
      "merge",
      "brush",
      "trace",
    ]);
  });
});

describe("the map's layer switches while the World Editor is open", () => {
  // Everything the editor's Layers panel switches itself
  const editorOwned = Object.values(SHARED_WORLD_LAYER_BINDINGS).flatMap((b) => b.visibilityLayers);
  const mapLayers = (on: MapLayerType[]): MapLayerData[] =>
    (["climate", "political", "rivers", "lakes", "country_labels"] as const).map((type) => ({
      type,
      data: { type: "FeatureCollection", features: [] },
      visible: on.includes(type),
    }));
  const mountMap = (worldEditorActive: boolean, on: MapLayerType[]) => {
    const fake = createFakeMapLibre({
      layers: ["fill-climate", ...editorOwned].map((id) => ({ id })),
    });
    // The map already holds these sources, so nothing is added over the layers above
    for (const { type } of mapLayers(on)) {
      const source = type === "country_labels" ? "source-country-labels" : `source-${type}`;
      fake.map.addSource(source, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
    }
    // What the editor's own switches do: hidden, at their own opacity
    const switchInEditor = () => {
      for (const id of editorOwned) {
        const layer = fake.layers.get(id)!;
        layer.layout.visibility = "none";
        layer.paint = { "fill-opacity": 0.3, "line-opacity": 0.3, "text-opacity": 0.3 };
      }
    };
    switchInEditor();
    const hook = renderHook(
      ({ layers, look }: { layers: MapLayerData[]; look: MapLook }) =>
        useWorldMapLayers({
          look,
          map: fake.map,
          isLoaded: true,
          layers,
          projectionMode: "globe",
          updateDistanceFade: () => {},
          labelFeaturesRef: { current: null },
          worldEditorActive,
        }),
      { initialProps: { layers: mapLayers(on), look: "standard" as MapLook } }
    );
    const visibility = (id: string) => fake.layers.get(id)!.layout.visibility;
    const show = (next: MapLayerType[], look: MapLook = "standard") =>
      hook.rerender({ layers: mapLayers(next), look });
    return { fake, visibility, show, switchInEditor };
  };

  it("shows and hides the climate zones as the map's switch says", () => {
    const { visibility, show } = mountMap(true, []);
    expect(visibility("fill-climate")).toBe("none");
    show(["climate"]);
    expect(visibility("fill-climate")).toBe("visible");
    show([]);
    expect(visibility("fill-climate")).toBe("none");
  });

  it("leaves what the editor's panel switches as the editor set it, also after the layers or base map change", () => {
    const { fake, visibility, show, switchInEditor } = mountMap(true, ["political", "rivers"]);
    switchInEditor();
    show(["political", "rivers", "lakes", "country_labels", "climate"]);
    show(["political", "rivers", "lakes", "country_labels", "climate"], "art");
    for (const id of editorOwned) {
      expect([id, visibility(id)]).toEqual([id, "none"]);
      expect(fake.layers.get(id)!.paint).toMatchObject({
        "fill-opacity": 0.3,
        "line-opacity": 0.3,
        "text-opacity": 0.3,
      });
    }
  });

  it("switches rivers, borders and country names from the map's layers once the editor is closed", () => {
    const { visibility } = mountMap(false, ["political", "rivers", "country_labels"]);
    expect(visibility("fill-rivers")).toBe("visible");
    expect(visibility("stroke-political")).toBe("visible");
    expect(visibility("country-name-labels")).toBe("visible");
    expect(visibility("fill-lakes")).toBe("none");
    expect(visibility("fill-climate")).toBe("none");
  });
});

describe("the country colours while the World Editor shows climate zones", () => {
  const layersWith = (on: MapLayerType[]): MapLayerData[] =>
    (["climate", "political"] as const).map((type) => ({
      type,
      data: { type: "FeatureCollection", features: [] },
      visible: on.includes(type),
    }));

  interface Props {
    on: MapLayerType[];
    editor: boolean;
    look?: MapLook;
    continent?: string;
  }

  /** The two hooks that paint the political fill, mounted in the order the world map mounts them. */
  const mountMap = (initial: Props) => {
    const fake = createFakeMapLibre({
      layers: [{ id: "fill-political" }, { id: "country-name-labels" }],
    });
    // No canvas container: the pointer handlers, which this is not about, stay unattached
    Object.assign(fake.map, {
      getCanvasContainer: () => null,
      getLayersOrder: () => [...fake.layers.keys()],
      moveLayer: jest.fn(),
      removeFeatureState: jest.fn(),
    });
    // The map already holds these sources, so the layers hook adds nothing over the fill
    for (const { type } of layersWith([])) {
      fake.map.addSource(`source-${type}`, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
    }
    const labelFeaturesRef = { current: null };
    const tooltipPopupRef = { current: null };
    // As the map holds them: the same arrays until a layer or its visibility changes
    const layerSets = new Map<string, MapLayerData[]>();
    const layersFor = (on: MapLayerType[]) => {
      const key = on.join();
      const layers = layerSets.get(key) ?? layersWith(on);
      layerSets.set(key, layers);
      return layers;
    };
    const hook = renderHook(
      ({ on, editor, look = "standard", continent }: Props) => {
        const layers = layersFor(on);
        const geographyFilter = continent
          ? ({ type: "continent", value: continent } as const)
          : null;
        useWorldMapInteractions({
          map: fake.map,
          isLoaded: true,
          layers,
          editorInteractionMode: editor ? "select" : undefined,
          labelFeaturesRef,
          tooltipPopupRef,
        });
        useWorldMapLayers({
          map: fake.map,
          isLoaded: true,
          layers,
          look,
          geographyFilter,
          projectionMode: "globe",
          updateDistanceFade: () => {},
          labelFeaturesRef,
          worldEditorActive: editor,
        });
      },
      { initialProps: initial }
    );
    return {
      fill: () => fake.layers.get("fill-political")!.paint["fill-opacity"],
      names: () => fake.layers.get("country-name-labels")!.paint["text-opacity"],
      setNames: (opacity: number) =>
        fake.map.setPaintProperty("country-name-labels", "text-opacity", opacity),
      show: (props: Props) => hook.rerender(props),
    };
  };
  /** Fully drawn, and the clear fill that still answers the pointer. */
  const full = politicalFillOpacity(false);
  const faded = politicalFillOpacity(true);

  it("fades them while climate zones are on and brings them back when they go off", () => {
    const { fill, show } = mountMap({ on: ["political"], editor: true });
    expect(fill()).toEqual(full);
    show({ on: ["political", "climate"], editor: true });
    expect(fill()).toEqual(faded);
    show({ on: ["political"], editor: true });
    expect(fill()).toEqual(full);
  });

  it("fades them when the editor opens over zones already on, and brings them back when it closes", () => {
    const { fill, show } = mountMap({ on: ["political", "climate"], editor: false });
    expect(fill()).toEqual(full);
    show({ on: ["political", "climate"], editor: true });
    expect(fill()).toEqual(faded);
    show({ on: ["political", "climate"], editor: false });
    expect(fill()).toEqual(full);
  });

  it("keeps them faded across a refresh of the map's layers", () => {
    const { fill, show } = mountMap({ on: ["political", "climate"], editor: true });
    // A new layers array, as a data refresh gives
    show({ on: ["climate", "political"], editor: true });
    expect(fill()).toEqual(faded);
  });

  it("follows a base map changed while the editor is open, with climate on and off", () => {
    for (const [on, resting] of [
      [["political"], full],
      [["political", "climate"], faded],
    ] as const) {
      const { fill, show } = mountMap({ on: [...on], editor: true });
      for (const look of ["art", "terrain"] as const) {
        show({ on: [...on], editor: true, look });
        expect(fill()).toEqual(faded);
        show({ on: [...on], editor: true, look: "standard" });
        expect(fill()).toEqual(resting);
      }
    }
  });

  it("never fades the main map for climate zones", () => {
    const { fill, show } = mountMap({ on: ["political"], editor: false });
    show({ on: ["political", "climate"], editor: false });
    expect(fill()).toEqual(full);
  });

  it("leaves the Terrain base map, which shows no zones, as it is", () => {
    const terrain = { editor: true, look: "terrain" as const };
    const { fill, show } = mountMap({ on: ["political"], ...terrain });
    const before = fill();
    show({ on: ["political", "climate"], ...terrain });
    expect(fill()).toEqual(before);
  });

  it("keeps a continent filter's colours and names when the layers or the base map change", () => {
    const inAurelia = ["==", ["get", "_continent"], "Aurelia"];
    const filteredFill = ["case", inAurelia, 0.6, 0.08];
    const filteredNames = ["case", inAurelia, COUNTRY_LABEL_OPACITY, 0.1];
    const { fill, names, show } = mountMap({ on: ["political"], editor: false });
    for (const props of [
      { on: ["political"] },
      { on: ["political", "climate"] },
      { on: ["political", "climate"], look: "terrain" },
      { on: ["political"], look: "standard" },
    ] satisfies Omit<Props, "editor">[]) {
      show({ ...props, editor: false, continent: "Aurelia" });
      expect(fill()).toEqual(filteredFill);
      expect(names()).toEqual(filteredNames);
    }
    show({ on: ["political"], editor: false });
    expect(fill()).toEqual(full);
    expect(names()).toEqual(COUNTRY_LABEL_OPACITY);
  });

  it("drops the filter while the editor is open, and leaves the names to the editor's panel after that", () => {
    const filtered = { on: ["political"], editor: false, continent: "Aurelia" } satisfies Props;
    const { fill, names, setNames, show } = mountMap(filtered);
    // The world map passes no filter to an open editor
    show({ on: ["political"], editor: true });
    expect(fill()).toEqual(full);
    expect(names()).toEqual(COUNTRY_LABEL_OPACITY);

    setNames(0.4);
    show({ on: ["political", "climate"], editor: true });
    expect(fill()).toEqual(faded);
    expect(names()).toBe(0.4);

    show(filtered);
    expect(fill()).not.toEqual(full);
    expect(names()).not.toBe(0.4);
  });

  it("does not put a hidden political layer back", () => {
    const { fill, show } = mountMap({ on: ["climate"], editor: false });
    expect(fill()).toBe(0);
    show({ on: ["climate"], editor: true });
    expect(fill()).toBe(0);
  });
});
