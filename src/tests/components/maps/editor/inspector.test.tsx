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
      },
    }),
    realms: {
      map: {
        display: { useQuery: () => ({ data: undefined }) },
      },
    },
    geoEditor: {
      getNationIdentity: { useQuery: () => ({ data: undefined }) },
      syncNationIdentity: {
        useMutation: () => ({ mutate: mockSyncIdentity, mutateAsync: mockSyncIdentity, isPending: false }),
      },
      recolorNationShape: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
      inspectDeleteNationShape: { useQuery: () => ({ data: undefined, isLoading: false }) },
      deleteNationShape: { useMutation: () => ({ mutate: jest.fn(), isPending: false }) },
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
    featureDetails: { areaSqKm: 1200, wikiPageTitle: "Caphiria" },
    parsedProperties: {},
    updatePropertiesMutation: { mutateAsync: jest.fn() },
    assignMutation: { isPending: false, mutate: jest.fn() },
    createCountryFromShapePending: false,
    createCountryFromShapeAction: jest.fn(),
    handleUnlink: jest.fn(),
    setMapSelectedCountry: jest.fn(),
    editor: { allFeatures: [], countryGeo: null, setMode: jest.fn() },
  }) as unknown as MapEditorOverlayReturnState;

describe("nation inspector", () => {
  it("leads with the nation's actions, before its sections", () => {
    const onEditShape = jest.fn();
    render(<NationInspector state={nationState(false)} nation={nation} onEditShape={onEditShape} onFlyTo={jest.fn()} />);
    const editShape = screen.getByRole("button", { name: "Edit shape" });
    const identity = screen.getByRole("button", { name: "Identity" });
    expect(editShape.compareDocumentPosition(identity) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(editShape);
    expect(onEditShape).toHaveBeenCalled();
  });

  it("keeps technical details for site admins", () => {
    const { unmount } = render(
      <NationInspector state={nationState(false)} nation={nation} onEditShape={jest.fn()} onFlyTo={jest.fn()} />
    );
    expect(screen.queryByRole("button", { name: "Technical details" })).not.toBeInTheDocument();
    unmount();
    render(<NationInspector state={nationState(true)} nation={nation} onEditShape={jest.fn()} onFlyTo={jest.fn()} />);
    expect(screen.getByRole("button", { name: "Technical details" })).toBeInTheDocument();
  });

  it("saves the shape name when the field is left", () => {
    mockSyncIdentity.mockClear();
    const state = nationState(false);
    render(<NationInspector state={state} nation={nation} onEditShape={jest.fn()} onFlyTo={jest.fn()} />);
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

describe("nation field", () => {
  it("offers to create a nation named what was typed", () => {
    const onCreate = jest.fn();
    render(
      <NationField value={null} nations={[{ id: "c1", name: "Urcea" }]} onLink={jest.fn()} onUnlink={jest.fn()} onCreate={onCreate} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Nation" }));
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
