/**
 * @jest-environment jsdom
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { resolveInspectorContext, type InspectorContextInput } from "~/lib/maps/editor/inspector-context";
import { TooltipProvider } from "~/components/ui/tooltip";
import { BuildingInspector } from "~/components/maps/editor/inspector/BuildingInspector";
import { ShapeToolInspector } from "~/components/maps/editor/inspector/ShapeToolInspector";
import { WorldOverviewInspector } from "~/components/maps/editor/inspector/WorldOverviewInspector";
import { INITIAL_BUILDING_DRAFTS } from "~/components/maps/editor/building/building-types";
import type { BorderEditorActions, BorderEditorState } from "~/hooks/useBorderEditor";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

jest.mock("~/hooks/useNotify", () => ({
  useNotify: () => ({ success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() }),
}));

jest.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({
      geo: { getMapLayer: { invalidate: jest.fn() }, getPoliticalFeatures: { invalidate: jest.fn() } },
      geoEditor: {
        mapHistory: { invalidate: jest.fn() },
        mapUndoState: { invalidate: jest.fn() },
        terrainUpdateStatus: { invalidate: jest.fn() },
        listRealmWaterAndRoutes: { invalidate: jest.fn() },
      },
    }),
    geoEditor: {
      createNationShape: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      editCoastline: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      transformArea: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      generateTerrainArea: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      applyContinentPatch: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      listRealmWaterAndRoutes: { useQuery: () => ({ data: { rivers: [], lakes: [], routes: [] } }) },
      createRealmRiver: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      createRealmLake: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      createRealmRoute: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      deleteRealmWaterOrRoute: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
    },
  },
}));

const baseCtx = (patch: Partial<InspectorContextInput> = {}): InspectorContextInput => ({
  isWorldMode: true,
  activeBuildingTool: null,
  editorMode: "view",
  inBorderEdit: false,
  hasExplicitFocus: false,
  multiSelectedCount: 0,
  hasSelectedFeature: false,
  hasSelectedNation: false,
  ...patch,
});

describe("resolveInspectorContext priority order", () => {
  it("prioritizes active world-building & trace tools above selections and placements", () => {
    expect(
      resolveInspectorContext(
        baseCtx({ activeBuildingTool: "continent", hasSelectedNation: true, inBorderEdit: true })
      )
    ).toBe("building");
    expect(
      resolveInspectorContext(
        baseCtx({ activeBuildingTool: "trace", hasSelectedNation: true })
      )
    ).toBe("trace");
  });

  it("prioritizes interior placement, then shape-tool, focus, multi-selection, feature, nation, and world-overview", () => {
    expect(resolveInspectorContext(baseCtx({ editorMode: "add-city", inBorderEdit: true }))).toBe("placement");
    expect(resolveInspectorContext(baseCtx({ inBorderEdit: true, hasSelectedNation: true }))).toBe("shape-tool");
    expect(resolveInspectorContext(baseCtx({ hasExplicitFocus: true, hasSelectedNation: true }))).toBe("focus");
    expect(resolveInspectorContext(baseCtx({ multiSelectedCount: 3, hasSelectedFeature: true }))).toBe(
      "multi-selection"
    );
    expect(resolveInspectorContext(baseCtx({ hasSelectedFeature: true, hasSelectedNation: true }))).toBe("feature");
    expect(resolveInspectorContext(baseCtx({ hasSelectedNation: true }))).toBe("nation");
    expect(resolveInspectorContext(baseCtx())).toBe("world-overview");
    expect(resolveInspectorContext(baseCtx({ isWorldMode: false }))).toBe("country");
  });
});

describe("BuildingInspector", () => {
  it("renders docked New Nation controls with live vertex badge and closes cleanly", () => {
    const onClose = jest.fn();
    render(
      <BuildingInspector
        activeTool="nation"
        realm="ostrava"
        map={null}
        canEditCoastline
        nations={[]}
        countries={[{ id: "c1", name: "Caphiria" }]}
        sketchPoints={[
          [0, 0],
          [5, 0],
          [5, 5],
        ]}
        sketchTarget={{ tab: "nation", kind: "polygon", label: "New nation border" }}
        applySeq={0}
        drafts={INITIAL_BUILDING_DRAFTS}
        onDraftsChange={jest.fn()}
        onStartSketch={jest.fn()}
        onStartTransform={jest.fn()}
        onResizeQuick={jest.fn()}
        onClearSketch={jest.fn()}
        trace={null}
        onTraceChange={jest.fn()}
        onFitTraceToView={() => null}
        onClose={onClose}
        onDone={jest.fn()}
      />
    );

    expect(screen.getByText("New nation")).toBeInTheDocument();
    expect(screen.getByText("3 pts")).toBeInTheDocument();
    expect(screen.getByLabelText("Nation shape name")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close New nation" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("ShapeToolInspector", () => {
  const mockBorderState = {
    featureId: "f1",
    mode: "brush",
    isDirty: false,
    moveSharedEdges: true,
    neighbors: [{ featureId: "f2", displayName: "Valeria" }],
    neighborGeometries: {},
    dirtyNeighbors: {},
    splitLine: [],
    mergeTargets: [],
    geometry: null,
    originalGeometry: null,
    selectedVertex: null,
    traceStart: null,
    lastSaved: null,
  } as unknown as BorderEditorState;

  const mockBorderActions = {
    setMoveSharedEdges: jest.fn(),
    undo: jest.fn(),
    redo: jest.fn(),
    repair: jest.fn(),
    smooth: jest.fn(),
    naturalize: jest.fn(),
    simplify: jest.fn(),
    clearSplitLine: jest.fn(),
    toggleMergeTarget: jest.fn(),
  } as unknown as BorderEditorActions;

  it("shows brush controls and toggles smoothly between Tool options and Nation details", () => {
    render(
      <ShapeToolInspector
        borderState={mockBorderState}
        borderActions={mockBorderActions}
        nationName="Caphiria"
        brushRadius={25}
        onBrushRadius={jest.fn()}
        brushTargetId="f2"
        onBrushTarget={jest.fn()}
        sharedEdgesLocked={false}
        onDone={jest.fn()}
        nationInspector={<div>Nation details pane</div>}
      />
    );

    expect(screen.getByText("Brush territory")).toBeInTheDocument();
    expect(screen.getByText("25 km")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Nation details" }));
    expect(screen.getByText("Nation details pane")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Tool options" }));
    expect(screen.getByText("Geometry clean-up")).toBeInTheDocument();
  });
});

describe("WorldOverviewInspector", () => {
  it("shows realm stats, active trace chip, and fail-closed coastline gating on quick actions", () => {
    const onActivateTool = jest.fn();
    const onToggleTraceVisible = jest.fn();
    render(
      <TooltipProvider>
        <WorldOverviewInspector
          realmName="Ostrava"
          nationCount={12}
          unclaimedCount={3}
          canEdit
          canEditCoastline={false}
          trace={{
            url: "blob:scan",
            fileName: "atlas-scan.png",
            bounds: [-10, -10, 10, 10],
            opacity: 0.5,
            visible: true,
          }}
          onToggleTraceVisible={onToggleTraceVisible}
          onActivateTool={onActivateTool}
        />
      </TooltipProvider>
    );

    expect(screen.getByText("12 nations")).toBeInTheDocument();
    expect(screen.getByText("3 unclaimed")).toBeInTheDocument();
    expect(screen.getByText("atlas-scan.png")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Hide trace image" }));
    expect(onToggleTraceVisible).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /New nation/i }));
    expect(onActivateTool).toHaveBeenCalledWith("nation");

    expect(screen.getByRole("button", { name: /New continent/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Edit coastline/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Sculpt terrain/i })).toBeDisabled();

    expect(screen.getByText(/Needs attention in the outline/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss tip" }));
    expect(screen.queryByText(/Needs attention in the outline/i)).not.toBeInTheDocument();
  });
});
