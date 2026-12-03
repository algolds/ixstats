import { fireEvent, render, screen } from "@testing-library/react";
import { EditorTopBar } from "~/components/maps/editor/shell/EditorTopBar";
import { EditorSearch } from "~/components/maps/editor/shell/EditorSearch";
import { MapSettingsPopover } from "~/components/maps/core/components/MapSettingsPopover";
import { HistoryList } from "~/components/maps/editor/outline/HistoryList";

const mockSearchHits = [
  { type: "country", id: "caphiria", name: "Caphiria", countryId: "c1", centroidLng: 10, centroidLat: 20 },
  { type: "label", id: "lbl-1", name: "North Sea", countryId: null, centroidLng: 5, centroidLat: 55 },
];

const mockHistoryQueries: Array<Record<string, unknown>> = [];
const mockHistoryItems = [
  {
    id: "e2",
    summary: "Added city Aurelia",
    byName: "You",
    createdAt: new Date().toISOString(),
    revertedAt: new Date().toISOString(),
    canRevert: false,
  },
  {
    id: "e1",
    summary: "Reshaped Caphiria",
    byName: "You",
    createdAt: new Date().toISOString(),
    revertedAt: null,
    canRevert: true,
  },
];

jest.mock("~/components/maps/core/MapRealmContext", () => ({ useMapRealm: () => "ostrava" }));
jest.mock("~/hooks/useNotify", () => ({ useNotify: () => ({ success: jest.fn(), error: jest.fn() }) }));
jest.mock("~/components/ui/value-select", () => jest.requireActual("~/tests/helpers/native-value-select"));
jest.mock("~/trpc/react", () => ({
  api: {
    useUtils: () => ({
      geoCore: { listCountries: { invalidate: jest.fn() }, getMapBundleMarkers: { invalidate: jest.fn() }, getMapBundleDetail: { invalidate: jest.fn() } },
      realms: { map: { version: { invalidate: jest.fn() } } },
      geoEditor: { mapHistory: { invalidate: jest.fn() }, mapUndoState: { invalidate: jest.fn() } },
    }),
    geoCore: {
      searchFeatures: {
        useQuery: (_input: unknown, opts: { enabled: boolean }) => ({
          data: opts.enabled ? mockSearchHits : undefined,
        }),
      },
    },
    geoEditor: {
      mapHistory: {
        useQuery: (input: Record<string, unknown>) => {
          mockHistoryQueries.push(input);
          return { data: { items: mockHistoryItems }, isLoading: false };
        },
      },
      mapUndoState: {
        useQuery: () => ({ data: { undo: { id: "e1", summary: "Reshaped Caphiria" }, redo: null } }),
      },
      revertMapChange: {
        useMutation: () => ({ mutate: jest.fn(), isPending: false }),
      },
    },
  },
}));

beforeEach(() => {
  mockHistoryQueries.length = 0;
});

describe("EditorTopBar breadcrumbs and save status", () => {
  it("renders clickable ancestor breadcrumbs and fades Saved while keeping Saving visible", () => {
    const goRealm = jest.fn();
    const goNation = jest.fn();
    const history = { canUndo: false, canRedo: false, onUndo: jest.fn(), onRedo: jest.fn() };
    const { rerender } = render(
      <EditorTopBar
        title="Aurelia"
        crumbs={[
          { label: "Ostrava", onClick: goRealm },
          { label: "Caphiria", onClick: goNation },
        ]}
        savedAt={1000}
        onDone={jest.fn()}
        history={history}
        status="saved"
      />
    );

    expect(screen.getByRole("heading", { name: "Aurelia" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ostrava" }));
    fireEvent.click(screen.getByRole("button", { name: "Caphiria" }));
    expect(goRealm).toHaveBeenCalledTimes(1);
    expect(goNation).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Saved").className).toContain("facet-fade-out");

    rerender(
      <EditorTopBar
        title="Aurelia"
        onDone={jest.fn()}
        history={history}
        status="saving"
        settings={<MapSettingsPopover buttonSize="icon-sm" align="end" />}
      />
    );
    expect(screen.getByText("Saving…").className).not.toContain("facet-fade-out");
    expect(screen.getByRole("button", { name: "Map settings" })).toBeInTheDocument();
  });
});

describe("EditorSearch", () => {
  it("lists realm-wide nations and labels and flies to coordinates", () => {
    const onPick = jest.fn();
    const onFlyTo = jest.fn();
    const { rerender } = render(
      <EditorSearch
        value="ca"
        onValueChange={jest.fn()}
        placeholder="Find a nation or place"
        onEnter={jest.fn()}
        onPick={onPick}
        onFlyTo={onFlyTo}
      />
    );

    const input = screen.getByRole("searchbox", { name: "Search the map" });
    fireEvent.focus(input);
    expect(screen.getByText("Nation")).toBeInTheDocument();
    expect(screen.getByText("Label")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Caphiria/ }));
    expect(onPick).toHaveBeenCalledWith(mockSearchHits[0]);

    rerender(
      <EditorSearch
        value="41.9, 12.5"
        onValueChange={jest.fn()}
        placeholder="Find a nation or place"
        onEnter={jest.fn()}
        onPick={onPick}
        onFlyTo={onFlyTo}
      />
    );
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onFlyTo).toHaveBeenCalledWith(12.5, 41.9);
  });
});

describe("HistoryList", () => {
  it("marks undone entries, shows You are here above the undo target, and sends server filters", () => {
    render(<HistoryList nation={{ id: "c1", name: "Caphiria" }} />);

    expect(screen.getByText("Undone")).toBeInTheDocument();
    expect(screen.getByText("You are here")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revert" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Mine" }));
    fireEvent.click(screen.getByRole("button", { name: "Caphiria only" }));
    const last = mockHistoryQueries.at(-1);
    expect(last).toMatchObject({ realm: "ostrava", mine: true, countryId: "c1" });
  });
});
