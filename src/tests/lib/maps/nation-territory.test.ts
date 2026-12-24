import type { Feature, FeatureCollection, Geometry } from "geojson";
import { nationTerritory } from "~/lib/maps/nation-territory";

const collection = (features: Feature[]): FeatureCollection => ({
  type: "FeatureCollection",
  features,
});
const city = (
  name: string,
  population: number | null,
  { isCapital = false, countryId = "urc" } = {}
): Feature => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [10, 20] },
  properties: { id: `city-${name}`, name, population, isCapital, countryId },
});
const square = (west: number, east: number): Geometry => ({
  type: "Polygon",
  coordinates: [
    [
      [west, 0],
      [east, 0],
      [east, 10],
      [west, 10],
      [west, 0],
    ],
  ],
});
const province = (name: string, geometry = square(0, 20), countryId = "urc"): Feature => ({
  type: "Feature",
  geometry,
  properties: { id: `prov-${name}`, name, countryId },
});
const names = (places: { name: string }[]) => places.map(({ name }) => name);

describe("nationTerritory", () => {
  it("lists only the nation's own provinces, by name, and cities, capital first, then by population", () => {
    const { provinces, cities } = nationTerritory(
      {
        subdivisions: collection([
          province("Westmarch"),
          province("Afar", square(0, 20), "bur"),
          province("Émeraude"),
          province("Harren"),
        ]),
        cities: collection([
          city("Unknown", null),
          city("Small", 5_000),
          city("Foreign", 9_000_000, { countryId: "bur" }),
          city("Large", 2_000_000),
          city("Seat", 80_000, { isCapital: true }),
        ]),
      },
      "urc"
    );

    expect(names(provinces)).toEqual(["Émeraude", "Harren", "Westmarch"]);
    expect(names(cities)).toEqual(["Seat", "Large", "Small", "Unknown"]);
    expect(cities[0]).toEqual({
      id: "city-Seat",
      name: "Seat",
      lng: 10,
      lat: 20,
      population: 80_000,
      isCapital: true,
    });
  });

  describe("the capital", () => {
    const capitals = (
      named: string | null,
      cities = [city("Seat", 1, { isCapital: true }), city("Old Town", 2)]
    ) =>
      nationTerritory(
        { cities: collection(cities), subdivisions: collection([]) },
        "urc",
        named
      ).cities.map(({ name, isCapital }) => (isCapital ? `${name}*` : name));

    it("is the city the nation names, whatever case it's in, over the one the map marks", () => {
      expect(capitals(" old town ")).toEqual(["Old Town*", "Seat"]);
    });
    it("is the city the map marks when the nation names none", () => {
      expect(capitals(null)).toEqual(["Seat*", "Old Town"]);
      expect(capitals("  ")).toEqual(["Seat*", "Old Town"]);
    });
    it("is no city when the one the nation names isn't on the map", () => {
      expect(capitals("Atlantis")).toEqual(["Old Town", "Seat"]);
    });
    it("is one city when several match", () => {
      const twins = [city("Seat", 9), city("Seat", 1, { isCapital: true })];
      expect(capitals("Seat", twins)).toEqual(["Seat*", "Seat"]);
      const marked = [city("A", 1, { isCapital: true }), city("B", 2, { isCapital: true })];
      expect(capitals(null, marked)).toEqual(["A*", "B"]);
    });
  });

  it("places a province at the middle of its outline, also across the 180° line", () => {
    const islands: Geometry = {
      type: "MultiPolygon",
      coordinates: [square(176, 180), square(-180, -172)].map(
        (g) => (g as { coordinates: number[][][] }).coordinates
      ),
    };
    const { provinces } = nationTerritory(
      { cities: collection([]), subdivisions: collection([province("A"), province("B", islands)]) },
      "urc"
    );

    expect(provinces[0]).toMatchObject({ lng: 10, lat: 5, population: null, isCapital: false });
    expect(provinces[1]).toMatchObject({ lng: 182, lat: 5 });
  });

  it("is empty before the map's features load", () => {
    expect(nationTerritory(undefined, "urc")).toEqual({ provinces: [], cities: [] });
  });
});
