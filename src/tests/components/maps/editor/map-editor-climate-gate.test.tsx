/**
 * @jest-environment jsdom
 *
 * The world editor names a realm for its climate check only with that realm's `map_coastline` power, and only in
 * world mode: without a realm the outline neither lists nor asks for anything (climate-check.test.tsx).
 */
import { render } from "@testing-library/react";

const display = jest.fn();
const outline = jest.fn();
function mockNothing() {
  return null;
}

jest.mock("~/components/maps/core/hooks/useRealmMapDisplay", () => ({
  useRealmMapDisplay: () => display(),
}));
jest.mock("~/components/maps/editor/hooks/useMapEditorOverlayState", () => ({
  useMapEditorOverlayState: () => ({
    editor: { allFeatures: [], mode: "view", lastSavedAt: null, selectedFeature: null },
    borderState: { lastSaved: null },
    borderActions: {},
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
    outline(props.climateRealm);
    return null;
  },
}));
jest.mock("~/components/maps/editor/shell/EditorShell", () => ({
  EditorShell: ({ outline: panel }: { outline: React.ReactNode }) => panel,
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
