import { applyOverlayToggle } from "~/lib/maps/overlay-registry";
import { toggleUnderTerritory, withTerritory } from "~/lib/maps/territory-overlays";

const vis = { cities: false, subdivisions: false, wealth: false, population: true };

describe("territory layers over the viewer's own", () => {
  it("shows provinces and cities without touching the viewer's choice", () => {
    expect(withTerritory(vis, true)).toEqual({ ...vis, cities: true, subdivisions: true });
    expect(vis).toEqual({ cities: false, subdivisions: false, wealth: false, population: true });
    expect(withTerritory(vis, false)).toEqual(vis);
  });

  it("leaves Cities off when only the page showed them", () => {
    const { vis: next, takesLayers } = toggleUnderTerritory(vis, "cities");
    expect(next).toEqual(vis);
    expect(takesLayers).toBe(true);
  });

  it("turns Cities off when the viewer had them on", () => {
    const { vis: next, takesLayers } = toggleUnderTerritory({ ...vis, cities: true }, "cities");
    expect(next).toEqual(vis);
    expect(takesLayers).toBe(true);
  });

  it("toggles any other layer as usual", () => {
    expect(toggleUnderTerritory(vis, "wealth")).toEqual({
      vis: applyOverlayToggle(vis, "wealth"),
      takesLayers: false,
    });
  });
});
