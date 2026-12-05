import { resolveMapInspectorContext } from "~/components/maps/core/components/resolve-map-inspector";
import { distanceKm } from "~/lib/maps/geo-math";
import { EARTH_RADIUS_KM } from "~/lib/maps/planet";
import { parseCoordinates } from "~/lib/maps/parse-coordinates";
import { parseCoordinates as editorParseCoordinates } from "~/lib/maps/editor/parse-coordinates";
import {
  getSnapEnabled,
  getSnapTolerance,
  setSnapEnabled,
  setSnapTolerance,
  subscribeEditorPrefs,
} from "~/lib/maps/editor-prefs";

describe("Batch 3: unified right inspector resolver", () => {
  it("resolves a single active inspector with pin > route > feature > country > none priority", () => {
    expect(
      resolveMapInspectorContext({
        pinOpen: true,
        routeOpen: true,
        featureOpen: true,
        countryOpen: true,
      })
    ).toBe("pin");
    expect(
      resolveMapInspectorContext({
        pinOpen: false,
        routeOpen: true,
        featureOpen: true,
        countryOpen: true,
      })
    ).toBe("route");
    expect(
      resolveMapInspectorContext({
        pinOpen: false,
        routeOpen: false,
        featureOpen: true,
        countryOpen: true,
      })
    ).toBe("feature");
    expect(
      resolveMapInspectorContext({
        pinOpen: false,
        routeOpen: false,
        featureOpen: false,
        countryOpen: true,
      })
    ).toBe("country");
    expect(
      resolveMapInspectorContext({
        pinOpen: false,
        routeOpen: false,
        featureOpen: false,
        countryOpen: false,
      })
    ).toBe("none");
  });
});

describe("Batch 3: planet-aware geo-math & shared parseCoordinates", () => {
  it("scales haversine distance linearly with custom planet radiusKm", () => {
    const earth = distanceKm([0, 0], [0, 10], EARTH_RADIUS_KM);
    const doublePlanet = distanceKm([0, 0], [0, 10], EARTH_RADIUS_KM * 2);
    expect(doublePlanet).toBeCloseTo(earth * 2, 6);
  });

  it("shares parseCoordinates between main map and editor entrypoints", () => {
    expect(parseCoordinates).toBe(editorParseCoordinates);
    expect(parseCoordinates("41.9, -12.5")).toEqual([-12.5, 41.9]);
    expect(parseCoordinates("95, 10")).toBeNull();
  });
});

describe("Batch 3: live editor-prefs subscription", () => {
  it("notifies subscribers immediately when snap settings change", () => {
    const listener = jest.fn();
    const unsubscribe = subscribeEditorPrefs(listener);
    try {
      const prevEnabled = getSnapEnabled();
      const prevTol = getSnapTolerance();
      setSnapEnabled(!prevEnabled);
      expect(getSnapEnabled()).toBe(!prevEnabled);
      setSnapTolerance(0.042);
      expect(getSnapTolerance()).toBe(0.042);
      expect(listener).toHaveBeenCalledTimes(2);
      // Restore defaults
      setSnapEnabled(prevEnabled);
      setSnapTolerance(prevTol);
    } finally {
      unsubscribe();
    }
  });
});
