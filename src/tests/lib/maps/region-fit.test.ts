import { area } from "@turf/area";
import type { MultiPolygon, Polygon } from "geojson";
import { carveRegion, fitRegionsToOutline } from "~/lib/maps/region-fit";
import { shapeIssues } from "~/lib/maps/editor/shape-issues";

const rect = (x0: number, y0: number, x1: number, y1: number): Polygon => ({
  type: "Polygon",
  coordinates: [
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
      [x0, y0],
    ],
  ],
});
const km2 = (g: Polygon | MultiPolygon | null) => (g ? area({ type: "Feature", properties: {}, geometry: g }) / 1e6 : 0);

describe("regions follow the outline", () => {
  const west = { id: "w", geometry: rect(0, 0, 1, 1) };
  const east = { id: "e", geometry: rect(1, 0, 2, 1) };

  it("changes nothing when the outline still fits its regions", () => {
    expect(fitRegionsToOutline([west, east], rect(0, 0, 2, 1), rect(0, 0, 2, 1))).toEqual([]);
  });

  it("clips a region to a smaller outline", () => {
    const changed = fitRegionsToOutline([west, east], rect(0, 0, 1.5, 1), rect(0, 0, 2, 1));
    expect(changed.map((c) => c.id)).toEqual(["e"]);
    expect(km2(changed[0]!.geometry)).toBeCloseTo(km2(rect(1, 0, 1.5, 1)), -2);
  });

  it("gives ground the nation gained to the nearest region", () => {
    const changed = fitRegionsToOutline([west, east], rect(0, 0, 3, 1), rect(0, 0, 2, 1));
    expect(changed.map((c) => c.id)).toEqual(["e"]);
    expect(km2(changed[0]!.geometry)).toBeCloseTo(km2(rect(1, 0, 3, 1)), -2);
  });

  it("drops a region that is left entirely outside", () => {
    expect(fitRegionsToOutline([west, east], rect(0, 0, 1, 1), rect(0, 0, 2, 1))).toEqual([{ id: "e", geometry: null }]);
  });

  it("never spreads regions over ground no region covered before the edit", () => {
    // Only West is drawn; the nation runs 0..4. Nudging the far coast (4 -> 4.5) gains 4..4.5 only.
    const changed = fitRegionsToOutline([west], rect(0, 0, 4.5, 1), rect(0, 0, 4, 1));
    expect(changed).toHaveLength(1);
    expect(km2(changed[0]!.geometry)).toBeCloseTo(km2(rect(0, 0, 1, 1)) + km2(rect(4, 0, 4.5, 1)), -2);
  });

  it("leaves a region it cannot measure as it was", () => {
    const broken = { id: "b", geometry: { type: "Polygon", coordinates: [[[0, 0]]] } as Polygon };
    expect(fitRegionsToOutline([broken, west], rect(0, 0, 1, 1), rect(0, 0, 1, 1))).toEqual([]);
  });
});

describe("a new region carves its ground out of the others", () => {
  it("shrinks overlapped regions and leaves the rest alone", () => {
    const carved = carveRegion(rect(0.5, 0, 1.5, 1), [
      { id: "w", geometry: rect(0, 0, 1, 1) },
      { id: "far", geometry: rect(5, 5, 6, 6) },
    ]);
    expect(carved.map((c) => c.id)).toEqual(["w"]);
    expect(km2(carved[0]!.geometry)).toBeCloseTo(km2(rect(0, 0, 0.5, 1)), -2);
  });
});

describe("save-time shape issues", () => {
  it("finds nothing wrong with a clean shape", () => {
    expect(shapeIssues(rect(0, 0, 1, 1), [{ featureId: "n", name: "Urcea", geometry: rect(1, 0, 2, 1) }])).toEqual([]);
  });

  it("names the neighbour a shape overlaps", () => {
    const issues = shapeIssues(rect(0, 0, 1.5, 1), [{ featureId: "n", name: "Urcea", geometry: rect(1, 0, 2, 1) }]);
    expect(issues.map((i) => [i.kind, i.with])).toEqual([["overlap", "Urcea"]]);
  });

  it("flags a border that crosses itself", () => {
    const bowtie: Polygon = { type: "Polygon", coordinates: [[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]] };
    expect(shapeIssues(bowtie, []).map((i) => i.kind)).toContain("self-intersection");
  });

  it("flags slivers: tiny separate pieces of a nation", () => {
    const withSliver: MultiPolygon = {
      type: "MultiPolygon",
      coordinates: [rect(0, 0, 1, 1).coordinates, rect(3, 3, 3.001, 3.001).coordinates],
    };
    expect(shapeIssues(withSliver, []).map((i) => i.kind)).toEqual(["sliver"]);
  });
});
