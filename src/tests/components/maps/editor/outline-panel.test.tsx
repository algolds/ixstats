import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import type { EditorFeature } from "~/hooks/map-editor/editor-types";
import { OutlinePanel } from "~/components/maps/editor/outline/OutlinePanel";
import type { MapEditorOverlayReturnState } from "~/components/maps/editor/hooks/useMapEditorOverlayState";
import { stubResizeObserver } from "~/tests/helpers/resize-observer";

jest.mock("~/components/maps/core/hooks/useRealmMapDisplay", () => ({
  useRealmMapDisplay: () => undefined,
  useRealmRelief: () => ({ available: false, shown: false, toggle: jest.fn() }),
}));
jest.mock("~/components/maps/core/MapRealmContext", () => ({ useMapRealm: () => "ostrava" }));
jest.mock("~/trpc/react", () => ({
  api: {
    geoFeatures: { listRealmLabels: { useQuery: () => ({ data: [] }) } },
    geoEditor: {
      realmEditQueue: {
        useQuery: (_input: object, opts: { enabled: boolean }) => ({
          data: opts.enabled
            ? [{ id: "q1", countryName: "Caphiria", editType: "border_adjust" }]
            : [],
        }),
      },
      realmSyncOverview: {
        useQuery: () => ({ data: { mismatches: [] } }),
      },
      listMapNotes: {
        useQuery: () => ({ data: [] }),
      },
    },
  },
}));

beforeAll(() => {
  stubResizeObserver();
  Element.prototype.scrollIntoView = jest.fn();
});

beforeEach(() => window.localStorage.clear());

const nation = (
  featureId: string,
  displayName: string,
  countryId: string | null,
  stats: { areaSqKm?: number; regionCount?: number; population?: number | null } = {}
) => ({
  featureId,
  displayName,
  fillColor: "#336699",
  centroidLng: 1,
  centroidLat: 2,
  countryId,
  areaSqKm: stats.areaSqKm ?? 100,
  regionCount: stats.regionCount,
  population: stats.population,
  isClaimed: !!countryId,
});

const feature = (id: string, type: EditorFeature["type"], name: string): EditorFeature => ({
  id,
  type,
  name,
  properties: { wikiPageTitle: name },
});

function makeState(patch: Partial<Record<string, unknown>>) {
  const editor = {
    allFeatures: [] as EditorFeature[],
    selectedFeature: null,
    selectedIds: new Set<string>(),
    countryGeo: null,
    gapFeatures: null,
    showGaps: false,
    setShowGaps: jest.fn(),
    featuresLoading: false,
    guides: [],
    setGuides: jest.fn(),
    isMutating: false,
    ...(patch.editor as object),
  };
  return {
    isWorldMode: true,
    activeCountryId: null,
    mapSelectedCountry: null,
    featureList: [],
    validationData: undefined,
    layerStates: {},
    setLayerStates: jest.fn(),
    editorVisibleLayers: new Set<string>(),
    toggleEditorLayer: jest.fn(),
    autoMatchMutation: { isPending: false, mutate: jest.fn() },
    syncMutation: { isPending: false, mutate: jest.fn() },
    handleMapSelect: jest.fn(),
    handleSelectFeature: jest.fn(),
    zoomToFeature: jest.fn(),
    ...patch,
    editor,
  } as unknown as MapEditorOverlayReturnState;
}

const renderPanel = (
  state: MapEditorOverlayReturnState,
  onSelectNation = jest.fn(),
  onSelectRequest = jest.fn(),
  labelsRealm: string | null = null,
  extra: Partial<ComponentProps<typeof OutlinePanel>> = {}
) =>
  render(
    <OutlinePanel
      state={state}
      filter=""
      labelsRealm={labelsRealm}
      onSelectNation={onSelectNation}
      onFlyTo={jest.fn()}
      onSelectLabel={jest.fn()}
      onSelectRequest={onSelectRequest}
      onLeaveNation={() => state.handleMapSelect(null)}
      {...extra}
    />
  );

describe("editor outline", () => {
  it("lists the realm's nations and unclaimed shapes, and drills into one when picked", () => {
    const onSelectNation = jest.fn();
    const caphiria = nation("f1", "Caphiria", "c1");
    renderPanel(
      makeState({ featureList: [nation("f2", "Slot 4", null), caphiria] }),
      onSelectNation
    );
    expect(screen.getByText("Nations · 1")).toBeInTheDocument();
    expect(screen.getByText("Unclaimed shapes · 1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Caphiria`) }));
    expect(onSelectNation).toHaveBeenCalledWith(caphiria);
  });

  it("shows linking problems under Needs attention", () => {
    renderPanel(
      makeState({
        featureList: [nation("f1", "Urceopolis", "c5")],
        validationData: {
          issues: [],
          linked: [
            { countryId: "c5", countryName: "Urcea", featureId: "f1", featureName: "Urceopolis" },
          ],
        },
      })
    );
    expect(
      screen.getByText("Shape “Urceopolis” is named differently from Urcea")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Match shapes to nations by name" })
    ).toBeInTheDocument();
  });

  it("inside a nation lists its features by section and goes back to all nations", () => {
    const state = makeState({
      activeCountryId: "c1",
      editor: {
        allFeatures: [feature("r1", "subdivision", "Venceia"), feature("c1", "city", "Aurelia")],
      },
    });
    renderPanel(state);
    expect(screen.getByText("Regions · 1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Aurelia" }));
    expect(state.handleSelectFeature).toHaveBeenCalledWith(expect.objectContaining({ id: "c1" }));
    fireEvent.click(screen.getByRole("button", { name: "All nations" }));
    expect(state.handleMapSelect).toHaveBeenCalledWith(null);
  });

  it("has no way back to the nation list in the country editor", () => {
    renderPanel(makeState({ isWorldMode: false, activeCountryId: "c1" }));
    expect(screen.queryByRole("button", { name: "All nations" })).not.toBeInTheDocument();
  });

  it("lists players' requests for the realm's map editors and opens one", () => {
    const onSelectRequest = jest.fn();
    renderPanel(makeState({}), jest.fn(), onSelectRequest, "ostrava");
    fireEvent.click(screen.getByRole("button", { name: "Caphiria asks to change its border" }));
    expect(onSelectRequest).toHaveBeenCalledWith("q1");
  });

  it("remembers a folded section across remounts", () => {
    const state = makeState({ featureList: [nation("f1", "Caphiria", "c1")] });
    const first = renderPanel(state);
    fireEvent.click(screen.getByRole("button", { name: "Nations · 1" }));
    expect(screen.queryByRole("button", { name: new RegExp(`^Caphiria`) })).not.toBeInTheDocument();
    first.unmount();

    renderPanel(state);
    expect(screen.getByRole("button", { name: "Nations · 1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: new RegExp(`^Caphiria`) })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Nations · 1" }));
    expect(screen.getByRole("button", { name: new RegExp(`^Caphiria`) })).toBeInTheDocument();
  });

  it("collapses the whole panel from its Hide outline button", () => {
    const onCollapse = jest.fn();
    renderPanel(makeState({}), jest.fn(), jest.fn(), null, { onCollapse });
    fireEvent.click(screen.getByRole("button", { name: "Hide outline" }));
    expect(onCollapse).toHaveBeenCalledTimes(1);
  });

  it("shows area, regions and population under each nation, leaving out what is missing", () => {
    renderPanel(
      makeState({
        featureList: [
          nation("f1", "Caphiria", "c1", {
            areaSqKm: 1204330,
            regionCount: 12,
            population: 8400000,
          }),
          nation("f2", "Urcea", "c2", { areaSqKm: 500, regionCount: 0, population: null }),
        ],
      })
    );
    expect(screen.getByText("1,204,330 km² · 12 regions · 8.4M people")).toBeInTheDocument();
    expect(screen.getByText("500 km²")).toBeInTheDocument();
  });

  it("sorts the nations by size from the sort control", () => {
    renderPanel(
      makeState({
        featureList: [
          nation("f1", "Caphiria", "c1", { areaSqKm: 100 }),
          nation("f2", "Urcea", "c2", { areaSqKm: 900 }),
        ],
      })
    );
    const sort = screen.getByRole("radiogroup", { name: "Sort nations" });
    fireEvent.click(within(sort).getByRole("radio", { name: "Size" }));
    const names = screen.getAllByRole("button").map((b) => b.textContent ?? "");
    const at = (prefix: string) => names.findIndex((t) => t.startsWith(prefix));
    expect(at("Urcea")).toBeLessThan(at("Caphiria"));
  });

  it("marks the nation on the map as the selected row and reports hover on its row", () => {
    const onHover = jest.fn();
    const caphiria = nation("f1", "Caphiria", "c1");
    renderPanel(
      makeState({
        featureList: [caphiria, nation("f2", "Urcea", "c2")],
        mapSelectedCountry: {
          featureId: "f1",
          displayName: "Caphiria",
          countryId: "c1",
          fillColor: "#000",
          centroidLng: 1,
          centroidLat: 2,
        },
      }),
      jest.fn(),
      jest.fn(),
      null,
      { onHover }
    );
    expect(screen.getByRole("button", { name: new RegExp(`^Caphiria`) })).toHaveAttribute(
      "aria-current",
      "true"
    );

    const row = screen.getByRole("button", { name: new RegExp(`^Urcea`) });
    fireEvent.pointerOver(row);
    expect(onHover).toHaveBeenLastCalledWith({ kind: "nation", featureId: "f2" });
    fireEvent.pointerOut(row, { relatedTarget: document.body });
    expect(onHover).toHaveBeenLastCalledWith(null);
    act(() => row.focus());
    expect(onHover).toHaveBeenLastCalledWith({ kind: "nation", featureId: "f2" });
  });
});
