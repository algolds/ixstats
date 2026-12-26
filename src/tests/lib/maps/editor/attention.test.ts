import type { Polygon } from "geojson";
import type { EditorFeature } from "~/hooks/map-editor/editor-types";
import { attentionGroups, nationAttention, realmAttention, requestAttention } from "~/lib/maps/editor/attention";

const square = (x: number, y: number, size: number): Polygon => ({
  type: "Polygon",
  coordinates: [
    [
      [x, y],
      [x + size, y],
      [x + size, y + size],
      [x, y + size],
      [x, y],
    ],
  ],
});

const region = (id: string, name: string, geometry: Polygon, wiki?: string): EditorFeature => ({
  id,
  type: "subdivision",
  name,
  geometry,
  properties: wiki ? { wikiPageTitle: wiki } : {},
});

const city = (id: string, name: string, coordinates: [number, number]): EditorFeature => ({
  id,
  type: "city",
  name,
  coordinates,
  properties: {},
});

describe("realm attention", () => {
  it("is empty without validation data", () => {
    expect(realmAttention(undefined)).toEqual([]);
  });

  it("lists nations without a shape, broken links and name mismatches", () => {
    const items = realmAttention({
      issues: [
        { type: "no_map_link", countryId: "n1", countryName: "Talahar" },
        { type: "orphan_geometry", countryId: "n2", countryName: "Kirav" },
        { type: "stale_map_link", countryId: "gone", countryName: "(deleted)", featureId: "f9" },
        { type: "missing_area_sync", countryId: "n3", countryName: "Urcea", featureId: "f3" },
      ],
      linked: [
        { countryId: "n4", countryName: "Caphiria", featureId: "f4", featureName: "Caphiria" },
        { countryId: "n5", countryName: "Urcea", featureId: "f5", featureName: "Urceopolis" },
      ],
    });
    expect(items.map((i) => [i.kind, i.countryId ?? i.featureId])).toEqual([
      ["shapeless-nation", "n1"],
      ["shapeless-nation", "n2"],
      ["broken-link", "f9"],
      ["name-mismatch", "n5"],
    ]);
    expect(items[3]!.label).toBe("Shape “Urceopolis” is named differently from Urcea");
  });
});

describe("nation attention", () => {
  const outline = square(0, 0, 10);

  it("is empty for a clean nation", () => {
    const features = [
      region("a", "West", square(0, 0, 5), "West"),
      region("b", "East", square(5, 0, 5), "East"),
      city("c", "Aurelia", [2, 2]),
    ];
    expect(nationAttention({ features, outline, gaps: [] })).toEqual([]);
  });

  it("flags overlapping regions, regions outside the border, stray cities, gaps and missing wiki articles", () => {
    const features = [
      region("a", "West", square(0, 0, 6), "West"),
      region("b", "East", square(5, 0, 5), "East"),
      region("c", "Beyond", square(9, 9, 3)),
      city("d", "Lost", [7, 8]),
    ];
    const gaps: EditorFeature[] = [{ id: "g1", type: "gap", name: "Gap", properties: {} }];
    const kinds = nationAttention({ features, outline, gaps }).map((i) => [i.kind, i.featureId]);
    expect(kinds).toEqual([
      ["overlap", "a"],
      ["region-outside", "c"],
      ["city-outside-region", "d"],
      ["gap", "g1"],
      ["missing-wiki", "c"],
    ]);
  });

  it("measures a nation across 180° as its parts either side, not the ring that jumps there", () => {
    // 170°E to 170°W, as the map stores it
    const jumping: Polygon = {
      type: "Polygon",
      coordinates: [[[170, 0], [-170, 0], [-170, 10], [170, 10], [170, 0]]], // prettier-ignore
    };
    const features = [
      region("a", "East", square(172, 2, 8), "East"),
      region("b", "West", square(-180, 2, 8), "West"),
      region("c", "Beyond", square(160, 2, 5), "Beyond"),
    ];
    const items = nationAttention({ features, outline: jumping, gaps: [] });
    expect(items.map((i) => [i.kind, i.featureId])).toEqual([["region-outside", "c"]]);
  });

  it("flags stranded cities, POIs, and peaks outside land as place-in-ocean without deleting them", () => {
    const features: EditorFeature[] = [
      region("a", "West", square(0, 0, 10), "West"),
      city("c_sea", "Sunken Port", [15, 5]),
      { id: "poi_sea", type: "poi", name: "Lost Beacon", coordinates: [-4, 2], properties: {} },
    ];
    const items = nationAttention({ features, outline, gaps: [] });
    const ocean = items.filter((item) => item.kind === "place-in-ocean");
    expect(ocean.map((item) => item.featureId)).toEqual(["c_sea", "poi_sea"]);
    expect(attentionGroups(ocean)[0]?.header).toBe("Outside the land or border");
  });
});

describe("player requests", () => {
  it("lists each pending request with who asks for what", () => {
    expect(
      requestAttention([
        { id: "q1", countryName: "Caphiria", editType: "border_adjust" },
        { id: "q2", countryName: "Urcea", editType: "city" },
      ])
    ).toEqual([
      {
        id: "request:q1",
        kind: "request",
        label: "Caphiria asks to change its border",
        requestId: "q1",
      },
      { id: "request:q2", kind: "request", label: "Urcea asks to change a city", requestId: "q2" },
    ]);
  });
});
