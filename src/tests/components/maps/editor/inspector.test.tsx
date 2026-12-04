import { fireEvent, render, screen } from "@testing-library/react";
import type { EditorFeature } from "~/hooks/map-editor/editor-types";
import { EmptyInspector } from "~/components/maps/editor/inspector/EmptyInspector";
import { MultiSelectionInspector } from "~/components/maps/editor/inspector/MultiSelectionInspector";
import { NationField } from "~/components/maps/editor/inspector/NationField";
import { NationInspector } from "~/components/maps/editor/inspector/NationInspector";
import type { MapEditorOverlayReturnState } from "~/components/maps/editor/hooks/useMapEditorOverlayState";
import type { MapEditorInstance } from "~/components/maps/editor/types/editor-state";
import { stubResizeObserver } from "~/tests/helpers/resize-observer";

const mockSyncIdentity = jest.fn();
const mockApprove = jest.fn();
const mockQueue: { data: object[] } = { data: [] };
const mockClaims: { data: object[] } = { data: [] };
const mockHistory: { data: { items: object[] } | undefined } = { data: undefined };

jest.mock("next/navigation", () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock("~/hooks/useNotify", () => ({ useNotify: () => ({ success: jest.fn(), error: jest.fn() }) }));
jest.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({
      geoCore: { listCountries: { invalidate: jest.fn() }, getMapBundleMarkers: { invalidate: jest.fn() }, getMapBundleDetail: { invalidate: jest.fn() } },
      realms: { map: { version: { invalidate: jest.fn() } } },
      geoEditor: {
        getNationIdentity: { invalidate: jest.fn() },
        mapHistory: { invalidate: jest.fn() },
        mapUndoState: { invalidate: jest.fn() },
        realmEditQueue: { invalidate: jest.fn() },
      },
    }),
    realms: {
      map: {
        display: { useQuery: () => ({ data: { realmSlug: "ostrava" } }) },
      },
      listClaims: { useQuery: () => mockClaims },
    },
    geoEditor: {
      getNationIdentity: { useQuery: () => ({ data: undefined }) },
      syncNationIdentity: {
        useMutation: () => ({ mutate: mockSyncIdentity, mutateAsync: mockSyncIdentity, isPending: false }),
      },
      recolorNationShape: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      inspectDeleteNationShape: { useQuery: () => ({ data: undefined, isLoading: false }) },
      deleteNationShape: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      realmEditQueue: { useQuery: () => mockQueue },
      mapHistory: { useQuery: () => mockHistory },
      realmApproveEdit: { useMutation: () => ({ mutate: mockApprove, isPending: false }) },
      realmRejectEdit: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      revertMapChange: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
    },
  },
}));
jest.mock("~/components/maps/core/MapRealmContext", () => ({ useMapRealm: () => "ostrava" }));
jest.mock("~/components/shared/flags/UnifiedCountryFlag", () => ({ UnifiedCountryFlag: () => null }));
jest.mock("~/components/maps/editor/components/WorldSlotTools", () => ({ WorldSlotTools: () => null }));
jest.mock("~/components/maps/editor/components/SovereigntyPanel", () => ({ SovereigntyPanel: () => null }));
jest.mock("~/components/maps/editor/components/ProvinceGeneratorPanel", () => ({ ProvinceGeneratorPanel: () => null }));

beforeAll(() => {
  stubResizeObserver();
  Element.prototype.scrollIntoView = jest.fn();
});

const nation = {
  featureId: "f1",
  displayName: "Caphiria",
  fillColor: "#336699",
  centroidLng: 1,
  centroidLat: 2,
  countryId: "c1",
};

const nationState = (isAdmin: boolean) =>
  ({
    isAdmin,
    selectedCountryName: "Caphiria",
    countries: [{ id: "c1", name: "Caphiria" }],
    featureDetails: { id: "ml1", areaSqKm: 1200, wikiPageTitle: "Caphiria" },
    parsedProperties: {},
    updatePropertiesMutation: { mutateAsync: jest.fn() },
    assignMutation: { isPending: false, mutate: jest.fn() },
    createCountryFromShapePending: false,
    createCountryFromShapeAction: jest.fn(),
    handleUnlink: jest.fn(),
    setMapSelectedCountry: jest.fn(),
    editor: { allFeatures: [], countryGeo: null, setMode: jest.fn() },
  }) as unknown as MapEditorOverlayReturnState;

const reviewProps = { requestRealm: "ostrava", canApproveRequests: true, onOpenRequest: jest.fn() };

describe("nation inspector", () => {
  it("leads with the nation's actions, before its sections", () => {
    const onEditShape = jest.fn();
    render(<NationInspector state={nationState(false)} nation={nation} onEditShape={onEditShape} onFlyTo={jest.fn()} {...reviewProps} />);
    const editShape = screen.getByRole("button", { name: "Edit shape" });
    const identity = screen.getByRole("button", { name: "Identity" });
    expect(editShape.compareDocumentPosition(identity) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(editShape);
    expect(onEditShape).toHaveBeenCalled();
  });

  it("keeps technical details for site admins", () => {
    const { unmount } = render(
      <NationInspector state={nationState(false)} nation={nation} onEditShape={jest.fn()} onFlyTo={jest.fn()} {...reviewProps} />
    );
    expect(screen.queryByRole("button", { name: "Technical details" })).not.toBeInTheDocument();
    unmount();
    render(<NationInspector state={nationState(true)} nation={nation} onEditShape={jest.fn()} onFlyTo={jest.fn()} {...reviewProps} />);
    expect(screen.getByRole("button", { name: "Technical details" })).toBeInTheDocument();
  });

  it("saves the shape name when the field is left", () => {
    mockSyncIdentity.mockClear();
    const state = nationState(false);
    render(<NationInspector state={state} nation={nation} onEditShape={jest.fn()} onFlyTo={jest.fn()} {...reviewProps} />);
    const field = screen.getByLabelText("Nation & shape name");
    fireEvent.change(field, { target: { value: "Caphiria Magna" } });
    fireEvent.blur(field);
    expect(mockSyncIdentity).toHaveBeenCalledWith({
      featureId: "f1",
      realm: "ostrava",
      name: "Caphiria Magna",
    });
  });
});

describe("nation inspector changes", () => {
  afterEach(() => {
    mockQueue.data = [];
    mockClaims.data = [];
    mockHistory.data = undefined;
  });

  it("shows only this nation's pending requests, approves inline and opens one on the map", () => {
    const onOpenRequest = jest.fn();
    mockQueue.data = [
      { id: "r1", countryId: "c1", countryName: "Caphiria", editType: "border_adjust", targetId: "ml1", createdAt: new Date() },
      { id: "r2", countryId: "c9", countryName: "Urcea", editType: "city", targetId: "ml9", createdAt: new Date() },
    ];
    render(
      <NationInspector
        state={nationState(false)}
        nation={nation}
        onEditShape={jest.fn()}
        onFlyTo={jest.fn()}
        {...reviewProps}
        onOpenRequest={onOpenRequest}
      />
    );
    expect(screen.getByText("Caphiria asks to change its border")).toBeInTheDocument();
    expect(screen.queryByText("Urcea asks to change a city")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Changes · 1 pending" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(mockApprove).toHaveBeenCalledWith({ editId: "r1", realm: "ostrava" });
    fireEvent.click(screen.getByRole("button", { name: "Show on map" }));
    expect(onOpenRequest).toHaveBeenCalledWith("r1");
  });

  it("lists this nation's pending claims with the claim review link, and its recent changes", () => {
    mockClaims.data = [
      {
        id: "k1",
        countryId: "c1",
        mapLayerFeatureId: null,
        wikiPageTitle: null,
        realm: { slug: "ostrava" },
        country: { name: "Caphiria" },
        user: { wikiNameClaims: [{ name: "Aldo" }], wikiAccountLinks: [] },
        createdAt: new Date(),
      },
    ];
    mockHistory.data = {
      items: [{ id: "h1", countryId: "c1", summary: "Moved a city", byName: "You", createdAt: new Date(), revertedAt: null, canRevert: true }],
    };
    render(<NationInspector state={nationState(false)} nation={nation} onEditShape={jest.fn()} onFlyTo={jest.fn()} {...reviewProps} />);
    expect(screen.getByText("Aldo claims Caphiria")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Review claims" })).toHaveAttribute("href", expect.stringContaining("ostrava"));
    expect(screen.getByText("Moved a city")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revert" })).toBeInTheDocument();
  });

  it("says when nothing is pending", () => {
    render(<NationInspector state={nationState(false)} nation={nation} onEditShape={jest.fn()} onFlyTo={jest.fn()} {...reviewProps} />);
    expect(screen.getByText("Nothing pending for this nation.")).toBeInTheDocument();
    expect(screen.getByText("No saved changes yet.")).toBeInTheDocument();
  });
});

describe("nation field", () => {
  it("offers to create a nation named what was typed", () => {
    const onCreate = jest.fn();
    render(
      <NationField value={null} nations={[{ id: "c1", name: "Urcea" }]} onLink={jest.fn()} onUnlink={jest.fn()} onCreate={onCreate} />
    );
    fireEvent.click(screen.getByRole("button", { name: "MyCountry link" }));
    fireEvent.change(screen.getByPlaceholderText("Find a nation"), { target: { value: "Talahar" } });
    fireEvent.click(screen.getByText("Create nation “Talahar” from this shape"));
    expect(onCreate).toHaveBeenCalledWith("Talahar");
  });
});

describe("multi-selection inspector", () => {
  const feature = (id: string, type: EditorFeature["type"]): EditorFeature => ({ id, type, name: id, properties: {} });

  it("names the count on Delete and combines only when two regions are selected", () => {
    const onDeleteAll = jest.fn();
    const editor = {
      allFeatures: [feature("a", "subdivision"), feature("b", "subdivision"), feature("c", "city")],
      selectedIds: new Set(["a", "b", "c"]),
      isMutating: false,
      pathfinderOperation: jest.fn(),
      toggleSelectId: jest.fn(),
    } as unknown as MapEditorInstance;
    render(<MultiSelectionInspector editor={editor} onDeleteAll={onDeleteAll} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete 3" }));
    expect(onDeleteAll).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    expect(editor.pathfinderOperation).toHaveBeenCalledWith("union");
  });
});

describe("empty inspector", () => {
  it("offers the common jobs whose tools are open", () => {
    const onPick = jest.fn();
    render(<EmptyInspector atRealm={false} enabled={(slot) => slot !== "water"} onPick={onPick} />);
    expect(screen.queryByRole("button", { name: "Draw a river" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add a city" }));
    expect(onPick).toHaveBeenCalledWith("place", "city");
  });
});
