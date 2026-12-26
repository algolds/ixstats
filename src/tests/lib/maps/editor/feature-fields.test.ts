import {
  FEATURE_FIELDS,
  formKindForMode,
  pickFieldValues,
  canAddPlacement,
  valuesFromProperties,
} from "~/lib/maps/editor/feature-fields";

describe("feature fields", () => {
  it("offers only the fields the server saves, name first", () => {
    expect(FEATURE_FIELDS.city.map((f) => f.key)).toEqual([
      "name",
      "cityType",
      "population",
      "isNationalCapital",
      "isSubdivisionCapital",
    ]);
    expect(FEATURE_FIELDS.subdivision.map((f) => f.key)).toEqual(["name", "type", "level", "capital", "population"]);
    expect(FEATURE_FIELDS.poi.map((f) => f.key)).toEqual(["name", "category", "description"]);
    expect(FEATURE_FIELDS.peak.map((f) => f.key)).toEqual(["name", "elevation"]);
    expect(FEATURE_FIELDS.river.map((f) => f.key)).toEqual(["name"]);
    expect(FEATURE_FIELDS.city.flatMap((f) => f.key)).not.toContain("foundedYear");
  });

  it("reads a placed feature's values from its properties", () => {
    expect(valuesFromProperties("city", "Aurelia", { cityType: "port", population: 1200 })).toEqual({
      name: "Aurelia",
      cityType: "port",
      population: 1200,
      isNationalCapital: false,
      isSubdivisionCapital: false,
    });
    expect(valuesFromProperties("peak", "Mons", { elevationMeters: 3100 }).elevation).toBe(3100);
    expect(valuesFromProperties("subdivision", "West", {}).level).toBe(1);
  });

  it("maps placement modes to their form", () => {
    expect(formKindForMode("add-city")).toBe("city");
    expect(formKindForMode("add-subdivision")).toBe("subdivision");
    expect(formKindForMode("add-poi")).toBe("poi");
    expect(formKindForMode("edit-city")).toBeNull();
    expect(formKindForMode("add-route")).toBeNull();
  });

  it("lets a placement be added once it is on the map and has a name", () => {
    const point = { coordinates: [1, 2], geometry: null };
    const nowhere = { coordinates: null, geometry: null };
    const line = { coordinates: null, geometry: { type: "LineString" } };
    expect(canAddPlacement("city", { name: " " }, point)).toBe(false);
    expect(canAddPlacement("city", { name: "Aurelia" }, nowhere)).toBe(false);
    expect(canAddPlacement("subdivision", { name: "West" }, nowhere)).toBe(false);
    expect(canAddPlacement("city", { name: "Aurelia" }, point)).toBe(true);
    expect(canAddPlacement("river", { name: "Tiber" }, line)).toBe(true);
  });

  it("picks the field values out of an editor form", () => {
    const form = { name: "Mons", elevation: 2100, coordinates: [1, 2], wikiPageTitle: "Mons" };
    expect(pickFieldValues("peak", form)).toEqual({ name: "Mons", elevation: 2100 });
  });
});
