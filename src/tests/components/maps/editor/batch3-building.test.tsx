import { fireEvent, render, screen } from "@testing-library/react";
import { DeleteNationShapeDialog } from "~/components/maps/editor/building/DeleteNationShapeDialog";
import { TraceImagePanel } from "~/components/maps/editor/building/TraceImagePanel";
import { WorldBuildingSheet } from "~/components/maps/editor/building/WorldBuildingSheet";

const deleteShapeMutate = jest.fn();
const createNationMutate = jest.fn();
const transformMutate = jest.fn();

jest.mock("~/hooks/useNotify", () => ({ useNotify: () => ({ success: jest.fn(), error: jest.fn() }) }));
jest.mock("~/components/ui/value-select", () => jest.requireActual("~/tests/helpers/native-value-select"));
jest.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({
      geoCore: { listCountries: { invalidate: jest.fn() }, getMapBundleMarkers: { invalidate: jest.fn() }, getMapBundleDetail: { invalidate: jest.fn() } },
      realms: { map: { version: { invalidate: jest.fn() } } },
      geoEditor: {
        mapHistory: { invalidate: jest.fn() },
        mapUndoState: { invalidate: jest.fn() },
        terrainUpdateStatus: { invalidate: jest.fn() },
      },
      geoFeatures: { listRealmWaterAndRoutes: { invalidate: jest.fn() } },
    }),
    geoEditor: {
      inspectDeleteNationShape: {
        useQuery: (_i: unknown, opts: { enabled: boolean }) => ({
          data: opts.enabled
            ? {
                featureId: "caphiria",
                displayName: "Caphiria",
                countryId: "c_1",
                countryName: "Caphiria",
                regionCount: 3,
                cities: [{ id: "ci_1", name: "Aurelia" }],
                pois: [{ id: "p_1", name: "Grand Harbor" }],
                peaks: [],
                storyPins: [],
              }
            : undefined,
          isLoading: false,
        }),
      },
      deleteNationShape: { useMutation: () => ({ mutate: deleteShapeMutate, isPending: false }) },
      createNationShape: { useMutation: () => ({ mutate: createNationMutate, isPending: false }) },
      editCoastline: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      transformArea: { useMutation: () => ({ mutate: transformMutate, isPending: false }) },
      generateTerrainArea: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
    },
    geoFeatures: {
      listRealmWaterAndRoutes: { useQuery: () => ({ data: { rivers: [], lakes: [], routes: [] } }) },
      createRealmRiver: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      createRealmLake: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      createRealmRoute: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      deleteRealmRiver: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      deleteRealmLake: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      deleteRealmRoute: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
    },
  },
}));

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

beforeEach(() => {
  deleteShapeMutate.mockReset();
  createNationMutate.mockReset();
  transformMutate.mockReset();
});

describe("DeleteNationShapeDialog", () => {
  it("lists unlinked cities and places and confirms deletion", () => {
    render(
      <DeleteNationShapeDialog
        open
        onOpenChange={jest.fn()}
        realm="ostrava"
        featureId="caphiria"
        displayName="Caphiria"
        onDeleted={jest.fn()}
      />
    );

    expect(screen.getByText(/3 regions removed/)).toBeInTheDocument();
    expect(screen.getByText(/Aurelia \(City\)/)).toBeInTheDocument();
    expect(screen.getByText(/Grand Harbor \(Place\)/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete shape" }));
    expect(deleteShapeMutate).toHaveBeenCalledWith({ realm: "ostrava", featureId: "caphiria" });
  });
});

describe("TraceImagePanel", () => {
  it("adjusts opacity and globe alignment bounds", () => {
    const onChange = jest.fn();
    render(
      <TraceImagePanel
        trace={{
          url: "blob:test",
          fileName: "master-map.png",
          bounds: [-20, -10, 20, 10],
          opacity: 0.5,
          visible: true,
        }}
        onChange={onChange}
        onFitToView={() => [-30, -15, 30, 15]}
      />
    );

    const slider = screen.getByRole("slider", { name: "Trace image opacity" });
    fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ opacity: 0.51 }));

    fireEvent.click(screen.getByRole("button", { name: "Fit to current view" }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ bounds: [-30, -15, 30, 15] })
    );
  });
});

describe("WorldBuildingSheet", () => {
  it("creates a nation shape from sketched vertices and transforms selected nations", () => {
    render(
      <WorldBuildingSheet
        open
        onOpenChange={jest.fn()}
        initialTab="nation"
        realm="ostrava"
        nations={[
          { featureId: "caphiria", displayName: "Caphiria", countryId: "c1" },
          { featureId: "urcea", displayName: "Urcea", countryId: "c2" },
        ]}
        countries={[{ id: "c1", name: "Caphiria" }]}
        sketchPoints={[
          [0, 0],
          [5, 0],
          [5, 5],
        ]}
        sketchTarget={{ tab: "nation", kind: "polygon", label: "New nation border" }}
        onStartSketch={jest.fn()}
        onClearSketch={jest.fn()}
        trace={null}
        onTraceChange={jest.fn()}
        onFitTraceToView={() => null}
        onMapChanged={jest.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText("Nation shape name"), { target: { value: "Valenholm" } });
    fireEvent.click(screen.getByRole("button", { name: "Create nation shape" }));
    expect(createNationMutate).toHaveBeenCalledWith(
      expect.objectContaining({ realm: "ostrava", name: "Valenholm" })
    );

    // Switch to Transform tab (Radix Tabs activates on mouseDown)
    const txTab = screen.getByRole("tab", { name: "Transform" });
    fireEvent.mouseDown(txTab);
    fireEvent.click(txTab);

    fireEvent.click(screen.getByLabelText("Caphiria"));
    fireEvent.click(screen.getByLabelText("Urcea"));
    fireEvent.click(screen.getByRole("button", { name: "Transform 2 selected" }));
    expect(transformMutate).toHaveBeenCalledWith(
      expect.objectContaining({ realm: "ostrava", featureIds: ["caphiria", "urcea"] })
    );
  });

  it("does not leak sketch points across unrelated tabs", () => {
    render(
      <WorldBuildingSheet
        open
        onOpenChange={jest.fn()}
        initialTab="coastline"
        realm="ostrava"
        nations={[]}
        countries={[]}
        sketchPoints={[
          [0, 0],
          [5, 0],
          [5, 5],
        ]}
        sketchTarget={{ tab: "nation", kind: "polygon", label: "New nation border" }}
        onStartSketch={jest.fn()}
        onClearSketch={jest.fn()}
        trace={null}
        onTraceChange={jest.fn()}
        onFitTraceToView={() => null}
        onMapChanged={jest.fn()}
      />
    );

    expect(screen.getByRole("button", { name: "Apply coastline edit" })).toBeDisabled();
  });

  it("enters on-map Transform mode from the Transform tab when onStartTransform is wired", () => {
    const onStartTransform = jest.fn();
    render(
      <WorldBuildingSheet
        open
        onOpenChange={jest.fn()}
        initialTab="transform"
        realm="ostrava"
        nations={[{ featureId: "caphiria", displayName: "Caphiria", countryId: "c1" }]}
        countries={[]}
        sketchPoints={[]}
        sketchTarget={null}
        onStartSketch={jest.fn()}
        onStartTransform={onStartTransform}
        onClearSketch={jest.fn()}
        trace={null}
        onTraceChange={jest.fn()}
        onFitTraceToView={() => null}
        onMapChanged={jest.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Select & drag on map" }));
    expect(onStartTransform).toHaveBeenCalledTimes(1);
  });
});
