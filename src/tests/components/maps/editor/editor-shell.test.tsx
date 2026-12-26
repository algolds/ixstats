import { fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { EditorShell } from "~/components/maps/editor/shell/EditorShell";
import { useSharedWorldLayerSync } from "~/components/maps/editor/hooks/useSharedWorldLayerSync";
import { useToolRail } from "~/components/maps/editor/shell/useToolRail";
import type { MapEditorOverlayReturnState } from "~/components/maps/editor/hooks/useMapEditorOverlayState";
import { stubResizeObserver } from "~/tests/helpers/resize-observer";

const mockDraftContextQuery = jest.fn((..._args: unknown[]) => ({ data: null }));
jest.mock("~/trpc/react", () => ({
  api: {
    geoEditor: {
      draftContext: {
        useQuery: (...args: unknown[]) => mockDraftContextQuery(...args),
      },
    },
  },
}));
jest.mock("~/components/maps/core/MapRealmContext", () => ({
  useMapRealm: () => "default",
}));

beforeAll(() => {
  stubResizeObserver();
  Element.prototype.scrollIntoView = jest.fn();
});

type ShellProps = Omit<ComponentProps<typeof EditorShell>, "phonePanel" | "onPhonePanelChange">;

/** The shell with the phone sheet's state held where the editor holds it. */
function Shell(props: ShellProps) {
  const [phonePanel, setPhonePanel] =
    useState<ComponentProps<typeof EditorShell>["phonePanel"]>(null);
  return <EditorShell {...props} phonePanel={phonePanel} onPhonePanelChange={setPhonePanel} />;
}

function renderShell() {
  return render(
    <Shell
      topBar={null}
      rail={<button type="button">Select</button>}
      outline={<div>Outline body</div>}
      inspector={<div>Inspector body</div>}
      dock={null}
    />
  );
}

describe("EditorShell phone bar", () => {
  it("shows Outline and Details buttons that open their panels in a sheet", () => {
    renderShell();

    expect(screen.getByRole("button", { name: "Outline" })).toHaveClass("min-h-11");
    expect(screen.getByRole("button", { name: "Details" })).toHaveClass("min-h-11");

    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    const details = screen.getByRole("dialog");
    expect(within(details).getByText("Details")).toBeInTheDocument();
    expect(within(details).getByText("Inspector body")).toBeInTheDocument();
  });

  it("opens the outline in a sheet from its button", () => {
    renderShell();

    fireEvent.click(screen.getByRole("button", { name: "Outline" }));
    const outline = screen.getByRole("dialog");
    expect(within(outline).getByText("Outline body")).toBeInTheDocument();
  });
});

describe("EditorShell outline column", () => {
  it("hides the desktop outline column completely when collapsed (no second vertical strip)", () => {
    render(
      <Shell
        topBar={null}
        rail={<button type="button">Select</button>}
        outline={<div>Outline body</div>}
        inspector={null}
        dock={null}
        outlineCollapsed
      />
    );
    expect(screen.queryByText("Outline body")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Outline")).not.toBeInTheDocument();
  });

  it("shows the outline when it is not collapsed", () => {
    render(
      <Shell
        topBar={null}
        rail={null}
        outline={<div>Outline body</div>}
        inspector={null}
        dock={null}
      />
    );
    expect(screen.getByText("Outline body")).toBeInTheDocument();
  });
});

describe("Plan 473 unified World Mode interior canvas & LayersSection sync", () => {
  function makeWorldState(overrides: Partial<MapEditorOverlayReturnState> = {}) {
    return {
      isWorldMode: true,
      activeEditorMode: "view",
      activeCountryId: "c_valen",
      toolsDisabled: false,
      isUnclaimed: false,
      mapSelectedCountry: { featureId: "valen", countryId: "c_valen", displayName: "Valen" },
      vertexEditDirty: false,
      borderState: { mode: "select", isDirty: false },
      borderActions: { setMode: jest.fn(), setMoveSharedEdges: jest.fn() },
      editor: {
        mode: "view",
        selectedFeature: null,
        countryGeo: null,
        setMode: jest.fn(),
      },
      enterBorderEdit: jest.fn(),
      handleExitBorderEdit: jest.fn(),
      ...overrides,
    } as unknown as MapEditorOverlayReturnState;
  }

  it("enables Draw Region, Place City/POI/Peak, Water & Routes, Measure, and Lasso in World Mode with a claimed nation selected", () => {
    const state = makeWorldState();
    const { result } = renderHook(() =>
      useToolRail(state, false, { canLabel: true, placingLabel: false, onPlaceLabel: jest.fn() })
    );

    expect(result.current.hasNation).toBe(true);
    expect(result.current.enabled("select")).toBe(true);
    expect(result.current.enabled("shape")).toBe(true);
    expect(result.current.enabled("region")).toBe(true);
    expect(result.current.enabled("place")).toBe(true);
    expect(result.current.enabled("water")).toBe(true);
    expect(result.current.enabled("measure")).toBe(true);
    expect(result.current.variantsOf("select").map((v) => v.id)).toEqual(["click", "lasso"]);
    expect(result.current.variantsOf("place").map((v) => v.id)).toContain("city");
  });

  it("keeps Shape and Measure enabled for unclaimed shapes while gating nation-owned interior slots", () => {
    const state = makeWorldState({
      activeCountryId: null,
      isUnclaimed: true,
      mapSelectedCountry: {
        featureId: "wildlands",
        countryId: null,
        displayName: "Wildlands",
        fillColor: "#888888",
        centroidLng: 0,
        centroidLat: 0,
      },
    });
    const { result } = renderHook(() =>
      useToolRail(state, false, { canLabel: true, placingLabel: false, onPlaceLabel: jest.fn() })
    );

    expect(result.current.hasNation).toBe(false);
    expect(result.current.enabled("shape")).toBe(true);
    expect(result.current.enabled("measure")).toBe(true);
    expect(result.current.enabled("region")).toBe(false);
    expect(result.current.enabled("water")).toBe(false);
    expect(result.current.disabledHint("region")).toMatch(/Link a nation first/);
  });

  it("syncs LayersSection visibility and opacity onto sharedWorldMap and restores defaults on unmount", () => {
    const existingLayers = new Set([
      "stroke-political",
      "overlay-subdivisions-fill",
      "country-name-labels",
      "fill-rivers",
    ]);
    const layoutCalls: Array<[string, string, unknown]> = [];
    const paintCalls: Array<[string, string, unknown]> = [];
    const fakeMap = {
      getLayer: (id: string) => (existingLayers.has(id) ? { id } : undefined),
      setLayoutProperty: (id: string, prop: string, val: unknown) => {
        layoutCalls.push([id, prop, val]);
      },
      setPaintProperty: (id: string, prop: string, val: unknown) => {
        paintCalls.push([id, prop, val]);
      },
      on: jest.fn(),
      off: jest.fn(),
    } as unknown as MapLibreMap;

    const { unmount } = renderHook(() =>
      useSharedWorldLayerSync(fakeMap, {
        border: { visible: false, locked: false, opacity: 1 },
        regions: { visible: true, locked: false, opacity: 0.4 },
        labels: { visible: false, locked: false, opacity: 1 },
        geography: { visible: true, locked: false, opacity: 0.5 },
      })
    );

    expect(layoutCalls).toContainEqual(["stroke-political", "visibility", "none"]);
    expect(layoutCalls).toContainEqual(["country-name-labels", "visibility", "none"]);
    expect(paintCalls).toContainEqual(["overlay-subdivisions-fill", "fill-opacity", 0.1]);
    expect(paintCalls).toContainEqual(["fill-rivers", "line-opacity", 0.425]);

    layoutCalls.length = 0;
    unmount();
    // Exiting the editor restores visibility on shared world map layers.
    expect(layoutCalls).toContainEqual(["stroke-political", "visibility", "visible"]);
    expect(layoutCalls).toContainEqual(["country-name-labels", "visibility", "visible"]);
  });
});
