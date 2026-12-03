import { fireEvent, render, screen } from "@testing-library/react";
import type { Polygon } from "geojson";
import { applyGeographyFilter } from "~/components/maps/core/hooks/useWorldMapInteractions";
import { politicalFillOpacity } from "~/components/maps/core/hooks/useWorldMapLayers";
import { LAYER_CONFIGS } from "~/lib/maps/map-config";
import { collectTraceFeatures, spliceTracedVertices } from "~/lib/maps/border-trace-splice";
import { slotEnabled, variantsFor, type SlotContext } from "~/lib/maps/editor/tool-slots";
import { createFakeMapLibre } from "~/tests/helpers/fake-maplibre";
import { buildEditorOverlayState } from "~/tests/helpers/editor-overlay-state";

jest.mock("~/trpc/react", () => ({
  api: {
    geoEditor: {
      inspectDeleteNationShape: { useQuery: () => ({ data: null }) },
      deleteNationShape: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      recolorNationShape: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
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
      updateRoute: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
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
  it("applyGeographyFilter preserves Terrain, Art, and Standard resting political fill opacity", () => {
    const fake = createFakeMapLibre({
      layers: [{ id: "fill-political", type: "fill" }],
    });

    for (const look of ["standard", "terrain", "art"] as const) {
      applyGeographyFilter(fake.map, null, look);
      expect(fake.layers.get("fill-political")?.paint["fill-opacity"]).toEqual(
        politicalFillOpacity(LAYER_CONFIGS.political.fillOpacity, look !== "standard")
      );
    }

    // Active geography filter overrides opacity, then clearing restores the exact terrain look opacity
    applyGeographyFilter(fake.map, { type: "continent", value: "Aurelia" }, "terrain");
    expect(fake.layers.get("fill-political")?.paint["fill-opacity"]).not.toEqual(
      politicalFillOpacity(LAYER_CONFIGS.political.fillOpacity, true)
    );
    applyGeographyFilter(fake.map, null, "terrain");
    expect(fake.layers.get("fill-political")?.paint["fill-opacity"]).toEqual(
      politicalFillOpacity(LAYER_CONFIGS.political.fillOpacity, true)
    );
  });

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

  it("scopes World Mode tool rail honestly when no interior EditorMap canvas is mounted", () => {
    const worldCtx: SlotContext = {
      selectionKind: "nation",
      hasNation: false,
      canLabel: true,
      isPhone: false,
      isCountryEditor: false,
      hasInteriorCanvas: false,
    };
    expect(slotEnabled("select", worldCtx)).toBe(true);
    expect(slotEnabled("shape", worldCtx)).toBe(true);
    expect(slotEnabled("place", worldCtx)).toBe(true);
    expect(slotEnabled("region", worldCtx)).toBe(false);
    expect(slotEnabled("water", worldCtx)).toBe(false);
    expect(slotEnabled("measure", worldCtx)).toBe(false);

    expect(variantsFor("select", "nation", false, false, false).map((v) => v.id)).toEqual([
      "click",
    ]);
    expect(variantsFor("place", "nation", false, false, false).map((v) => v.id)).toEqual(["label"]);
    expect(variantsFor("shape", "nation", false, false, false).map((v) => v.id)).toEqual([
      "reshape",
      "split",
      "merge",
      "brush",
      "trace",
    ]);
  });
});
