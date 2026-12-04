import { fireEvent, render, screen } from "@testing-library/react";
import { InspectorPanel } from "~/components/maps/editor/inspector/InspectorPanel";
import type { MapEditorOverlayReturnState } from "~/components/maps/editor/hooks/useMapEditorOverlayState";

jest.mock("~/trpc/react", () => ({ api: { useUtils: () => ({}) } }));
jest.mock("~/components/maps/editor/panels/WikiScannerPanel", () => ({ WikiScannerPanel: () => <p>Wiki scanner</p> }));
jest.mock("~/components/maps/editor/panels/StorylinesPanel", () => ({ StorylinesPanel: () => <p>Storylines</p> }));
jest.mock("~/components/maps/editor/components/ProvinceGeneratorPanel", () => ({ ProvinceGeneratorPanel: () => null }));

const state = {
  isWorldMode: false,
  activeCountryId: "c1",
  countryInfo: { name: "Caphiria" },
  wikiScanner: {},
  mapSelectedCountry: null,
  editor: {
    selectedIds: new Set<string>(),
    selectedFeature: null,
    mode: "view",
    allFeatures: [],
    countryGeo: { areaSqKm: 1200 },
    setMode: jest.fn(),
  },
} as unknown as MapEditorOverlayReturnState;

const renderPanel = () =>
  render(
    <InspectorPanel
      state={state}
      labelFocus={null}
      labelsRealm={null}
      onLabelFocus={jest.fn()}
      map={null}
      mapCentre={() => null}
      enabled={() => true}
      onPickTool={jest.fn()}
      onEditShape={jest.fn()}
      onFlyTo={jest.fn()}
    />
  );

describe("the country editor's inspector", () => {
  it("shows the player's own nation with its regions, wiki links and stories", () => {
    renderPanel();
    expect(screen.getByRole("heading", { name: "Caphiria" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Wiki links" }));
    expect(screen.getByText("Wiki scanner")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stories" }));
    expect(screen.getByText("Storylines")).toBeInTheDocument();
  });

  it("offers no linking, sovereignty or slot settings: those belong to the realm", () => {
    renderPanel();
    expect(screen.queryByRole("button", { name: "MyCountry link" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sovereignty" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Slot settings" })).not.toBeInTheDocument();
  });
});
