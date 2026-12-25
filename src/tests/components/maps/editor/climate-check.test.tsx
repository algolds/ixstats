/**
 * The editor's "Climate check": places where the drawn climate zone looks unlikely. Titles say what the model is
 * beside the drawn zone, a row flies there, and nothing shows (or is asked for) without the power.
 */
import { fireEvent, render, screen } from "@testing-library/react";

const useCheck = jest.fn();
const none = () => ({ data: undefined });
jest.mock("~/trpc/react", () => ({
  api: {
    geoEditor: {
      climateCheck: { useQuery: (...args: unknown[]) => useCheck(...args) },
      realmEditQueue: { useQuery: () => none() },
      realmSyncOverview: { useQuery: () => none() },
      listMapNotes: { useQuery: () => none() },
    },
  },
}));
jest.mock("~/components/maps/core/hooks/useRealmMapDisplay", () => ({
  useRealmMapDisplay: () => undefined,
  useRealmRelief: () => ({ available: false, shown: false, toggle: jest.fn() }),
}));
jest.mock("~/components/maps/core/MapRealmContext", () => ({ useMapRealm: () => "eurth" }));
jest.mock("~/hooks/useRealmMapVersion", () => ({
  useRealmMapVersion: () => ({ mapVersion: { version: 7 } }),
}));
jest.mock("~/lib/maps/editor/outline-prefs", () => ({
  readFolded: () => new Set<string>(),
  writeFolded: jest.fn(),
}));

import { ClimateCheck } from "~/components/maps/editor/outline/ClimateCheck";
import { OutlinePanel } from "~/components/maps/editor/outline/OutlinePanel";
import type { MapEditorOverlayReturnState } from "~/components/maps/editor/hooks/useMapEditorOverlayState";
import { stubResizeObserver } from "~/tests/helpers/resize-observer";

/** Enough of the editor's state for an empty realm's outline with its linking actions. */
const state = {
  isWorldMode: true,
  activeCountryId: null,
  mapSelectedCountry: null,
  featureList: [],
  layerStates: {},
  setLayerStates: jest.fn(),
  editorVisibleLayers: new Set<string>(),
  toggleEditorLayer: jest.fn(),
  autoMatchMutation: { isPending: false, mutate: jest.fn() },
  syncMutation: { isPending: false, mutate: jest.fn() },
  editor: { allFeatures: [], selectedFeature: null, selectedIds: new Set<string>(), guides: [] },
} as unknown as MapEditorOverlayReturnState;

beforeAll(stubResizeObserver);

const place = (id: string, reason: string, code = "Bw") => ({
  id,
  reason,
  code,
  areaKm2: 210_000,
  lng: 12,
  lat: -3,
});

const answer = (places: ReturnType<typeof place>[], total = places.length) =>
  useCheck.mockReturnValue({ data: { total, places } });

beforeEach(() => jest.clearAllMocks());

it("shows the total and flies to the place chosen", () => {
  answer([place("a", "wetter")], 14);
  const onFlyTo = jest.fn();
  render(<ClimateCheck realm="eurth" onFlyTo={onFlyTo} />);
  expect(screen.getByRole("button", { name: /Climate check · 14/ })).toBeTruthy();
  expect(screen.getByText("Bw, 210,000 km²")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Wetter than drawn/ }));
  expect(onFlyTo).toHaveBeenCalledWith(12, -3);
  // The map version is part of the question, so an edit asks again
  expect(useCheck.mock.calls[0]![0]).toEqual({ realm: "eurth", mapVersion: 7 });
});

it("names every kind of misfit", () => {
  answer(["drier", "warmer", "colder", "seasons"].map((reason) => place(reason, reason)));
  render(<ClimateCheck realm="eurth" onFlyTo={jest.fn()} />);
  for (const title of [
    "Drier than drawn",
    "Warmer than drawn",
    "Colder than drawn",
    "Different seasons than drawn",
  ]) {
    expect(screen.getByText(title)).toBeTruthy();
  }
});

it("says when the list is cut short", () => {
  answer([place("a", "wetter")], 120);
  render(<ClimateCheck realm="eurth" onFlyTo={jest.fn()} />);
  expect(screen.getByText("The largest 1 of 120 places.")).toBeTruthy();
});

it("renders nothing for an empty list", () => {
  answer([]);
  const { container } = render(<ClimateCheck realm="eurth" onFlyTo={jest.fn()} />);
  expect(container.innerHTML).toBe("");
});

it("sits in the outline under what needs attention, and is not asked for without the power", () => {
  answer([place("a", "wetter")]);
  const panel = (climateRealm: string | null) => (
    <OutlinePanel
      state={state}
      filter=""
      labelsRealm={null}
      climateRealm={climateRealm}
      onSelectNation={jest.fn()}
      onFlyTo={jest.fn()}
      onSelectLabel={jest.fn()}
      onSelectRequest={jest.fn()}
      onLeaveNation={jest.fn()}
    />
  );
  const { rerender } = render(panel(null));
  expect(screen.queryByText(/Climate check/)).toBeNull();
  expect(useCheck).not.toHaveBeenCalled();

  rerender(panel("eurth"));
  const headings = screen.getAllByRole("button").map((button) => button.textContent);
  expect(headings.indexOf("Climate check · 1")).toBeGreaterThan(
    headings.indexOf("Needs attention")
  );
});
