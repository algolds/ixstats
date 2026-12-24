/** The /maps state on top of the country card: what opens, what Back does, and whose layers show. */
import { act, renderHook } from "@testing-library/react";
import { useMapState } from "~/components/maps/core/hooks/useMapState";
import type { SelectedCountry, SelectedFeature } from "~/components/maps/core/IxWorldMap";
import { territoryCountryId } from "~/lib/maps/country-card-state";
import { freeAreaOffset } from "~/lib/maps/map-card-layout";
import { withTerritory } from "~/lib/maps/territory-overlays";

jest.mock("~/trpc/react", () => ({ api: { useUtils: () => ({}) } }));
jest.mock("~/hooks/useNotify", () => ({ useNotify: () => ({ info: jest.fn() }) }));
let mockIsMobile = false;
jest.mock("~/hooks/useIsMobile", () => ({ useIsMobile: () => mockIsMobile }));

const nation = (name: string, lng: number, lat: number): SelectedCountry => ({
  featureId: `f-${name}`,
  displayName: name,
  fillColor: "#123456",
  centroidLng: lng,
  centroidLat: lat,
  countryId: `c-${name}`,
});
const urcea = nation("Urcea", 40, 30);
const burgundie = nation("Burgundie", 50, 35);
const city: SelectedFeature = {
  id: "city-1",
  featureType: "city",
  name: "Urceopolis",
  countryId: urcea.countryId!,
  countryName: "Urcea",
  countrySlug: "urcea",
  coordinates: [41, 31],
};

function setup({ zoom = 2, showPopup = true } = {}) {
  const clearPin = jest.fn();
  const deactivatePinTool = jest.fn();
  const flyTo = jest.fn();
  const onCountrySelect = jest.fn();
  const mapRef = {
    current: {
      flyTo,
      fitBounds: jest.fn(),
      getMap: () => ({ getZoom: () => zoom }) as unknown as import("maplibre-gl").Map,
    },
  };
  const lapody = {
    properties: { _id: "f-Lapody", _displayName: "Lapody", _centroidLng: 20, _centroidLat: 10 },
  };
  const { result, rerender } = renderHook(
    ({ realm, pinTool, pin }: { realm: string; pinTool?: boolean; pin?: object }) =>
      useMapState({
        realm,
        userCountryId: null,
        showPopup,
        onCountrySelect,
        mapRef,
        getMapLayers: () => [{ type: "political", data: { features: [lapody] } }],
        isPinToolActive: pinTool ?? false,
        pinPosition: pin ?? null,
        dropPin: jest.fn(),
        clearPin,
        deactivatePinTool,
      }),
    { initialProps: { realm: "ixnay" } as { realm: string; pinTool?: boolean; pin?: object } }
  );
  return { result, rerender, flyTo, onCountrySelect, clearPin, deactivatePinTool };
}
type State = ReturnType<typeof setup>["result"]["current"];

const shown = (s: State) =>
  withTerritory(s.overlayVisibility, territoryCountryId(s.card.view) !== null);
const at = (s: State) => s.card.view && [s.card.view.nation.displayName, s.card.view.page];
const openState = (result: { current: State }) => {
  act(() => result.current.handleCountryClick(urcea));
  act(() => result.current.dispatchCard({ type: "openPage", page: "state" }));
};

beforeEach(() => {
  mockIsMobile = false;
});

describe("useMapState with the country card", () => {
  it("restores the viewer's layers when State closes", () => {
    const { result } = setup();
    act(() => result.current.toggleOverlay("cities"));
    const own = result.current.overlayVisibility;
    openState(result);
    expect(shown(result.current)).toMatchObject({ cities: true, subdivisions: true });
    expect(result.current.overlayVisibility).toBe(own);
    act(() => result.current.goBack());
    expect(shown(result.current)).toBe(own);
  });

  it("keeps Cities off after the viewer turns them off on State", () => {
    const { result } = setup();
    if (!result.current.overlayVisibility.cities) act(() => result.current.toggleOverlay("cities"));
    openState(result);
    act(() => result.current.toggleOverlay("cities"));
    expect(shown(result.current).cities).toBe(false);
    act(() => result.current.goBack());
    expect(at(result.current)).toEqual(["Urcea", "front"]);
    expect(shown(result.current).cities).toBe(false);
  });

  it("keeps Cities off when another nation is clicked with State still open", () => {
    const { result } = setup();
    openState(result);
    act(() => result.current.toggleOverlay("cities"));
    act(() => result.current.handleCountryClick(burgundie));
    expect(at(result.current)).toEqual(["Burgundie", "state"]);
    expect(shown(result.current).cities).toBe(false);
  });

  it("takes the colour and name a map click knows, and keeps them on a later address match", () => {
    const { result } = setup();
    const fromAddress = { ...urcea, displayName: "urcea", fillColor: "#e8e5da" };
    act(() => result.current.setSelectedCountry(fromAddress));
    act(() => result.current.dispatchCard({ type: "openPage", page: "economy" }));
    act(() => result.current.handleCountryClick(urcea));
    expect(result.current.selectedCountry).toEqual(urcea);
    expect(result.current.card.history).toHaveLength(1);
    act(() => result.current.setSelectedCountry({ ...urcea, fillColor: "#e8e5da" }));
    expect(result.current.selectedCountry).toEqual(urcea);
  });

  it("turns several layers off in one gesture on State", () => {
    const { result } = setup();
    openState(result);
    act(() => {
      result.current.toggleOverlay("cities");
      result.current.toggleOverlay("subdivisions");
    });
    expect(shown(result.current)).toMatchObject({ cities: false, subdivisions: false });
  });

  it("returns to the nation and page when a city panel closes", () => {
    const { result, onCountrySelect } = setup();
    openState(result);
    onCountrySelect.mockClear();
    act(() => result.current.handleFeatureClick(city));
    expect(result.current.selectedFeature).toEqual(city);
    expect(shown(result.current).cities).toBe(true);
    act(() => result.current.setSelectedFeature(null));
    expect(at(result.current)).toEqual(["Urcea", "state"]);
    expect(onCountrySelect).not.toHaveBeenCalled();
  });

  it("returns to the nation when a route panel closes", () => {
    const { result, onCountrySelect } = setup();
    openState(result);
    onCountrySelect.mockClear();
    act(() => result.current.handleRouteClick("route-1"));
    expect(result.current.selectedRouteId).toBe("route-1");
    act(() => result.current.handleEscapePress());
    expect(result.current.selectedRouteId).toBeNull();
    expect(at(result.current)).toEqual(["Urcea", "state"]);
    expect(onCountrySelect).not.toHaveBeenCalled();
  });

  it("steps back on Escape and closes from the front page", () => {
    const { result, onCountrySelect, flyTo } = setup();
    openState(result);
    act(() => result.current.visitNation(burgundie));
    expect(at(result.current)).toEqual(["Burgundie", "state"]);
    onCountrySelect.mockClear();
    flyTo.mockClear();

    act(() => result.current.handleEscapePress());
    expect(at(result.current)).toEqual(["Urcea", "state"]);
    expect(onCountrySelect).toHaveBeenLastCalledWith(urcea);
    expect(flyTo).toHaveBeenCalledWith(40, 30, 4, freeAreaOffset(false));

    act(() => result.current.handleEscapePress());
    expect(at(result.current)).toEqual(["Urcea", "front"]);
    expect(onCountrySelect).toHaveBeenCalledTimes(1);

    act(() => result.current.handleEscapePress());
    expect(result.current.selectedCountry).toBeNull();
    expect(onCountrySelect).toHaveBeenLastCalledWith(null);
    expect(flyTo).toHaveBeenCalledTimes(1);
  });

  it("takes up the pin, then turns the pin tool off on Escape, leaving the hidden card alone", () => {
    const { result, rerender, clearPin, deactivatePinTool } = setup();
    openState(result);
    rerender({ realm: "ixnay", pinTool: true, pin: { lng: 1, lat: 2 } });
    act(() => result.current.handleEscapePress());
    expect(clearPin).toHaveBeenCalledTimes(1);
    expect(deactivatePinTool).not.toHaveBeenCalled();

    rerender({ realm: "ixnay", pinTool: true });
    act(() => result.current.handleEscapePress());
    expect(deactivatePinTool).toHaveBeenCalledTimes(1);
    expect(at(result.current)).toEqual(["Urcea", "state"]);
  });

  it("clears the card when the realm changes", () => {
    const { result, rerender } = setup();
    openState(result);
    act(() => result.current.visitNation(burgundie));
    rerender({ realm: "eurth" });
    expect(result.current.card).toEqual({ view: null, history: [] });
  });

  it("does not fly to 0,0 for a nation that is not on the map", () => {
    const { result, flyTo, onCountrySelect } = setup();
    act(() =>
      result.current.visitNation({ featureId: "", countryId: "c-far", displayName: "Faraway" })
    );
    expect(result.current.selectedCountry).toMatchObject({ countryId: "c-far" });
    expect(onCountrySelect).toHaveBeenCalledWith(expect.objectContaining({ countryId: "c-far" }));
    expect(flyTo).not.toHaveBeenCalled();
  });

  it("reads a missing centre from the loaded map", () => {
    const { result, flyTo } = setup();
    act(() =>
      result.current.visitNation({
        featureId: "f-Lapody",
        countryId: "c-lap",
        displayName: "Lapody",
      })
    );
    expect(result.current.selectedCountry).toMatchObject({ centroidLng: 20, centroidLat: 10 });
    expect(flyTo).toHaveBeenCalledWith(20, 10, 4, freeAreaOffset(false));
  });

  it("fills in the centre of the open nation without counting it as another", () => {
    const { result } = setup();
    act(() =>
      result.current.visitNation({ featureId: "", countryId: "c-far", displayName: "Faraway" })
    );
    const { featureId } = result.current.selectedCountry!;
    const located = { ...nation("Faraway", 70, 20), countryId: "c-far" };
    act(() => result.current.setSelectedCountry(located));
    expect(result.current.selectedCountry).toMatchObject({
      featureId,
      centroidLng: 70,
      centroidLat: 20,
    });
  });

  it("centres a nation in the free area", () => {
    const { result, flyTo } = setup();
    act(() => result.current.handleCountryClick(urcea));
    expect(flyTo).toHaveBeenLastCalledWith(40, 30, 4, freeAreaOffset(false));
    expect(freeAreaOffset(false)).toEqual([-191, 0]);
    expect(freeAreaOffset(true)).toEqual([0, -124]);
  });

  it("centres above the sheet on a phone, and in the middle where no card shows", () => {
    mockIsMobile = true;
    const phone = setup();
    act(() => phone.result.current.handleCountryClick(urcea));
    expect(phone.flyTo).toHaveBeenLastCalledWith(40, 30, 4, freeAreaOffset(true));
    const embed = setup({ showPopup: false });
    act(() => embed.result.current.handleCountryClick(urcea));
    expect(embed.flyTo).toHaveBeenLastCalledWith(40, 30, 4, undefined);
  });

  it("flies to a province or city one step closer, never out, with the card still on State", () => {
    const { result, flyTo } = setup();
    openState(result);
    act(() => result.current.flyToPlace(41, 31));
    expect(flyTo).toHaveBeenLastCalledWith(41, 31, 5, freeAreaOffset(false));
    expect(at(result.current)).toEqual(["Urcea", "state"]);

    const close = setup({ zoom: 6 });
    act(() => close.result.current.flyToPlace(41, 31));
    expect(close.flyTo).toHaveBeenLastCalledWith(41, 31, 6, freeAreaOffset(false));
  });

  it("leaves the camera to Relations, which fits its own group, and flies anywhere else", () => {
    const { result, flyTo } = setup();
    act(() => result.current.handleCountryClick(urcea));
    act(() => result.current.dispatchCard({ type: "openPage", page: "relations" }));
    flyTo.mockClear();

    act(() => result.current.visitNation(burgundie));
    act(() => result.current.goBack());
    act(() => result.current.flyToNation(50, 35));
    expect(flyTo).not.toHaveBeenCalled();

    // Territory with no record has no Relations page to fit
    act(() => result.current.visitNation({ ...nation("Carnland", 30, 25), countryId: null }));
    expect(flyTo).toHaveBeenLastCalledWith(30, 25, 4, freeAreaOffset(false));
    act(() => result.current.goBack());
    expect(flyTo).toHaveBeenCalledTimes(1);

    // The open nation again: nothing new to fit, so it is centred as before
    act(() => result.current.handleCountryClick(urcea));
    expect(flyTo).toHaveBeenCalledTimes(2);
  });

  it("never zooms out to a nation picked in search", () => {
    const { result, flyTo } = setup({ zoom: 6 });
    act(() =>
      result.current.handleSearchResult({
        type: "country",
        id: urcea.featureId,
        name: "Urcea",
        countryId: urcea.countryId,
        centroidLng: 40,
        centroidLat: 30,
      })
    );
    expect(flyTo).toHaveBeenLastCalledWith(40, 30, 6, freeAreaOffset(false));
  });

  describe("choosing the open nation again keeps the way back", () => {
    const again: Array<[string, (s: State) => void]> = [
      [
        "from the address, under another region's id",
        (s) =>
          s.setSelectedCountry({
            ...burgundie,
            featureId: "f-isle",
            centroidLng: 0,
            centroidLat: 0,
          }),
      ],
      [
        "from search",
        (s) =>
          s.handleSearchResult({
            type: "country",
            id: "f-isle",
            name: "Burgundie isles",
            countryId: burgundie.countryId,
            centroidLng: 60,
            centroidLat: 36,
          }),
      ],
      [
        "from go to my nation",
        (s) => s.selectNation({ featureId: "", countryId: burgundie.countryId, displayName: "" }),
      ],
      [
        "from a neighbour row without a nation id",
        (s) =>
          s.visitNation({
            featureId: burgundie.featureId,
            countryId: null,
            displayName: "Burgundie",
          }),
      ],
    ];
    it.each(again)("%s", (_name, choose) => {
      const { result } = setup();
      openState(result);
      act(() => result.current.visitNation(burgundie));
      const before = result.current.card;
      act(() => choose(result.current));
      expect(result.current.card.history).toHaveLength(before.history.length);
      expect(result.current.selectedCountry).toMatchObject({
        featureId: burgundie.featureId,
        countryId: burgundie.countryId,
        fillColor: burgundie.fillColor,
        centroidLng: 50,
        centroidLat: 35,
      });
    });
  });
});
