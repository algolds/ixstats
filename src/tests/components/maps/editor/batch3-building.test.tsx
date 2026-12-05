import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { DeleteNationShapeDialog } from "~/components/maps/editor/building/DeleteNationShapeDialog";
import { TraceImagePanel } from "~/components/maps/editor/building/TraceImagePanel";
import {
  INITIAL_BUILDING_DRAFTS,
  type BuildingFormDrafts,
} from "~/components/maps/editor/building/building-types";
import { BuildingInspector } from "~/components/maps/editor/inspector/BuildingInspector";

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

type InspectorProps = Parameters<typeof BuildingInspector>[0];

/** The inspector as the host drives it: drafts held in state, everything else from `overrides`. */
function Inspector(overrides: Partial<InspectorProps> & Pick<InspectorProps, "activeTool">) {
  const [drafts, setDrafts] = useState<BuildingFormDrafts>(INITIAL_BUILDING_DRAFTS);
  return (
    <BuildingInspector
      realm="ostrava"
      map={null}
      canEditCoastline
      nations={[]}
      countries={[]}
      sketchPoints={[]}
      sketchTarget={null}
      applySeq={0}
      drafts={drafts}
      onDraftsChange={setDrafts}
      onStartSketch={jest.fn()}
      onStartTransform={jest.fn()}
      onResizeQuick={jest.fn()}
      onClearSketch={jest.fn()}
      trace={null}
      onTraceChange={jest.fn()}
      onFitTraceToView={() => null}
      onClose={jest.fn()}
      onDone={jest.fn()}
      {...overrides}
    />
  );
}

const TRIANGLE: [number, number][] = [
  [0, 0],
  [5, 0],
  [5, 5],
];
const NATION_SKETCH = { tab: "nation", kind: "polygon", label: "New nation border" } as const;

describe("BuildingInspector", () => {
  it("creates a nation shape from sketched vertices", () => {
    render(
      <Inspector
        activeTool="nation"
        countries={[{ id: "c1", name: "Caphiria" }]}
        sketchPoints={TRIANGLE}
        sketchTarget={NATION_SKETCH}
      />
    );

    fireEvent.change(screen.getByLabelText("Nation shape name"), { target: { value: "Valenholm" } });
    fireEvent.click(screen.getByRole("button", { name: "Create nation shape" }));
    expect(createNationMutate).toHaveBeenCalledWith(
      expect.objectContaining({ realm: "ostrava", name: "Valenholm" })
    );
  });

  it("transforms the selected nations", () => {
    render(
      <Inspector
        activeTool="transform"
        nations={[
          { featureId: "caphiria", displayName: "Caphiria", countryId: "c1" },
          { featureId: "urcea", displayName: "Urcea", countryId: "c2" },
        ]}
      />
    );

    fireEvent.click(screen.getByLabelText("Caphiria"));
    fireEvent.click(screen.getByLabelText("Urcea"));
    fireEvent.click(screen.getByRole("button", { name: "Transform 2 selected" }));
    expect(transformMutate).toHaveBeenCalledWith(
      expect.objectContaining({ realm: "ostrava", featureIds: ["caphiria", "urcea"] })
    );
  });

  it("does not leak another tool's sketch points into this tool", () => {
    render(<Inspector activeTool="coastline" sketchPoints={TRIANGLE} sketchTarget={NATION_SKETCH} />);
    expect(screen.getByRole("button", { name: "Apply coastline edit" })).toBeDisabled();
  });

  it("applies when the Apply counter goes up, and never again on a remount", () => {
    const sketch = { sketchPoints: TRIANGLE, sketchTarget: NATION_SKETCH } as const;
    const { rerender, unmount } = render(<Inspector activeTool="nation" {...sketch} applySeq={0} />);
    fireEvent.change(screen.getByLabelText("Nation shape name"), { target: { value: "Valenholm" } });
    rerender(<Inspector activeTool="nation" {...sketch} applySeq={1} />);
    expect(createNationMutate).toHaveBeenCalledTimes(1);

    // A panel opened later (another tool, or this one again) mounts with the counter already handled
    unmount();
    render(<Inspector activeTool="nation" {...sketch} applySeq={1} />);
    fireEvent.change(screen.getByLabelText("Nation shape name"), { target: { value: "Valenholm" } });
    expect(createNationMutate).toHaveBeenCalledTimes(1);
  });
});
