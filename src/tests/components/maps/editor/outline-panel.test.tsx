import { fireEvent, render, screen } from "@testing-library/react";
import type { EditorFeature } from "~/hooks/map-editor/editor-types";
import { OutlinePanel } from "~/components/maps/editor/outline/OutlinePanel";
import type { MapEditorOverlayReturnState } from "~/components/maps/editor/hooks/useMapEditorOverlayState";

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
          data: opts.enabled ? [{ id: "q1", countryName: "Caphiria", editType: "border_adjust" }] : [],
        }),
      },
    },
  },
}));

const nation = (featureId: string, displayName: string, countryId: string | null) => ({
  featureId,
  displayName,
  fillColor: "#336699",
  centroidLng: 1,
  centroidLat: 2,
  countryId,
  areaSqKm: 100,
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
    history: { actions: [], position: -1 },
    jumpToHistoryPosition: jest.fn(),
    isMutating: false,
    ...(patch.editor as object),
  };
  return {
    isWorldMode: true,
    activeCountryId: null,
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
  labelsRealm: string | null = null
) =>
  render(
    <OutlinePanel state={state} filter="" labelsRealm={labelsRealm} onSelectNation={onSelectNation} onFlyTo={jest.fn()} onSelectLabel={jest.fn()} onSelectRequest={onSelectRequest} onLeaveNation={() => state.handleMapSelect(null)} />
  );

describe("editor outline", () => {
  it("lists the realm's nations and unclaimed shapes, and drills into one when picked", () => {
    const onSelectNation = jest.fn();
    const caphiria = nation("f1", "Caphiria", "c1");
    renderPanel(makeState({ featureList: [nation("f2", "Slot 4", null), caphiria] }), onSelectNation);
    expect(screen.getByText("Nations · 1")).toBeInTheDocument();
    expect(screen.getByText("Unclaimed shapes · 1")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Caphiria" }));
    expect(onSelectNation).toHaveBeenCalledWith(caphiria);
  });

  it("shows linking problems under Needs attention", () => {
    renderPanel(
      makeState({
        featureList: [nation("f1", "Urceopolis", "c5")],
        validationData: {
          issues: [],
          linked: [{ countryId: "c5", countryName: "Urcea", featureId: "f1", featureName: "Urceopolis" }],
        },
      })
    );
    expect(screen.getByText("Shape “Urceopolis” is named differently from Urcea")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Match shapes to nations by name" })).toBeInTheDocument();
  });

  it("inside a nation lists its features by section and goes back to all nations", () => {
    const state = makeState({
      activeCountryId: "c1",
      editor: { allFeatures: [feature("r1", "subdivision", "Venceia"), feature("c1", "city", "Aurelia")] },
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
});
