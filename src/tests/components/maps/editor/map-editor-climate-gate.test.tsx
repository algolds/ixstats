/**
 * @jest-environment jsdom
 *
 * The world editor names a realm for its climate check only with that realm's `map_coastline` power, and only in
 * world mode: without a realm the outline neither lists nor asks for anything (climate-check.test.tsx). And on a phone
 * the outline sheet gives way to the map whenever one of its rows flies there.
 */
import { act, render } from "@testing-library/react";

const display = jest.fn();
const outline = jest.fn();
const shell = jest.fn();
const mockState = {
  handleSelectFeature: jest.fn(),
  zoomToFeature: jest.fn(),
  handleMapSelect: jest.fn(),
};
function mockNothing() {
  return null;
}

jest.mock("~/components/maps/core/hooks/useRealmMapDisplay", () => ({
  useRealmMapDisplay: () => display(),
}));
jest.mock("~/components/maps/editor/hooks/useMapEditorOverlayState", () => ({
  useMapEditorOverlayState: () => ({
    ...mockState,
    editor: {
      allFeatures: [],
      mode: "view",
      lastSavedAt: null,
      selectedFeature: null,
      refetchFeatures: jest.fn(),
    },
    borderState: { lastSaved: null },
    borderActions: { clearLastSaved: jest.fn() },
    activeEditorMode: "view",
    mapSelectedCountry: null,
    activeCountryId: null,
    featureList: [],
    countries: [],
    countryInfo: null,
  }),
}));
jest.mock("~/components/maps/editor/outline/OutlinePanel", () => ({
  OutlinePanel: (props: { climateRealm: string | null }) => {
    outline(props.climateRealm, props);
    return null;
  },
}));
jest.mock("~/components/maps/editor/shell/EditorShell", () => ({
  EditorShell: (props: { outline: React.ReactNode }) => {
    shell(props);
    return props.outline;
  },
}));
jest.mock("~/components/maps/editor/components/EditorCanvas", () => ({
  EditorCanvas: mockNothing,
}));
jest.mock("~/components/maps/editor/components/MapEditorAuxiliaryOverlays", () => ({
  MapEditorAuxiliaryOverlays: mockNothing,
}));
jest.mock("~/components/maps/editor/components/CursorTerrainProbe", () => ({
  CursorTerrainProbe: mockNothing,
}));
jest.mock("~/components/maps/editor/components/EditorConfirmDialog", () => ({
  EditorConfirmHost: mockNothing,
  confirmEditorAction: jest.fn(),
}));
jest.mock("~/components/maps/editor/import/ImportSheet", () => ({
  ImportSheet: mockNothing,
  useImportParam: () => ({}),
}));
jest.mock("~/components/maps/editor/components/useGeoJsonTransfer", () => ({
  useGeoJsonTransfer: () => ({}),
}));
jest.mock("~/components/maps/editor/hooks/useFitSelectedNation", () => ({
  useFitSelectedNation: mockNothing,
}));
jest.mock("~/components/maps/editor/hooks/useEditorKeyboardShortcuts", () => ({
  useEditorKeyboardShortcuts: mockNothing,
}));
jest.mock("~/components/maps/editor/hooks/useBorderEditorLayers", () => ({
  useBorderEditorLayers: mockNothing,
}));
jest.mock("~/components/maps/editor/hooks/useOutlineHoverHighlight", () => ({
  useOutlineHoverHighlight: () => jest.fn(),
}));
jest.mock("~/components/maps/editor/shell/useMapUndo", () => ({ useMapUndo: () => ({}) }));
jest.mock("~/components/maps/editor/shell/useToolRail", () => ({ useToolRail: () => ({}) }));
jest.mock("~/components/maps/editor/shell/useEditorMenuActions", () => ({
  useEditorMenuActions: () => ({}),
}));
jest.mock("~/components/maps/editor/drafts/EditorDraftsHost", () => ({
  useEditorDrafts: () => ({}),
}));
jest.mock("~/components/maps/editor/building/EditorBuildingHost", () => ({
  useEditorBuilding: () => ({}),
}));
jest.mock("~/components/maps/editor/output/EditorOutputHost", () => ({
  useEditorOutput: () => ({}),
}));
jest.mock("~/components/maps/editor/sync/EditorSyncHost", () => ({ useEditorSync: () => ({}) }));
jest.mock("~/components/maps/editor/collab/EditorCollabHost", () => ({
  useEditorCollab: () => ({}),
}));
jest.mock("~/hooks/useIsMobile", () => ({ useIsMobile: () => false }));

import MapEditorOverlay from "~/components/maps/editor/MapEditorOverlay";
import type { OutlinePanelProps } from "~/components/maps/editor/outline/OutlinePanel";

const realm = (mapPowers: object) => ({ realmSlug: "eurth", canEdit: true, mapPowers });
const climateRealm = (isWorldMode: boolean) => {
  render(<MapEditorOverlay countryId="" isWorldMode={isWorldMode} onExit={jest.fn()} />);
  return outline.mock.lastCall![0];
};

beforeEach(() => outline.mockClear());

it("names the realm with the coastline power", () => {
  display.mockReturnValue(realm({ map_coastline: true }));
  expect(climateRealm(true)).toBe("eurth");
});

it("names none with other map powers, none at all, or outside world mode", () => {
  display.mockReturnValue(realm({ map_import: true, map_approve: true }));
  expect(climateRealm(true)).toBeNull();
  display.mockReturnValue(undefined);
  expect(climateRealm(true)).toBeNull();
  display.mockReturnValue(realm({ map_coastline: true }));
  expect(climateRealm(false)).toBeNull();
});

describe("the phone's outline sheet", () => {
  const NATION = { featureId: "n1", centroidLng: 1, centroidLat: 2 };
  const panel = () => outline.mock.lastCall![1] as OutlinePanelProps;
  const sheet = () =>
    shell.mock.lastCall![0] as {
      phonePanel: "outline" | "details" | null;
      onPhonePanelChange: (next: "outline" | "details" | null) => void;
      outlineCollapsed: boolean;
    };
  const mount = () => {
    display.mockReturnValue(realm({}));
    render(<MapEditorOverlay countryId="" isWorldMode onExit={jest.fn()} />);
    act(() => sheet().onPhonePanelChange("outline"));
  };

  it.each([
    ["a place in the climate check, a note or a label", () => panel().onFlyTo(1, 2)],
    ["a nation", () => panel().onSelectNation(NATION as never)],
    [
      "a feature of the open nation",
      () => panel().state.handleSelectFeature({ id: "f1" } as never),
    ],
    ["a gap", () => panel().state.zoomToFeature({ id: "gap" } as never)],
    ["a reverted change", () => panel().onReverted!([0, 0, 1, 1])],
  ])("closes when %s flies the map, and leaves the desktop column alone", async (_row, choose) => {
    mount();
    expect(sheet().phonePanel).toBe("outline");
    await act(async () => void choose());
    expect(sheet().phonePanel).toBeNull();
    expect(sheet().outlineCollapsed).toBe(false);
  });

  it("stays for what does not fly: leaving a feature, and the Details sheet", () => {
    mount();
    act(() => panel().state.handleSelectFeature(null));
    expect(sheet().phonePanel).toBe("outline");
    act(() => sheet().onPhonePanelChange("details"));
    act(() => panel().onFlyTo(1, 2));
    expect(sheet().phonePanel).toBe("details");
  });
});
