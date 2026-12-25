/**
 * A region's edge takes the border's own points only where it runs along the border. Both ends on the border is not
 * enough: a straight cut from border to border would be bent round the coast, and the region behind it lost.
 */
import type { Polygon, Position } from "geojson";
import { snapToCountryBorderRing } from "~/components/maps/editor/hooks/vertex-edit-geometry";
import { runsAlong } from "~/lib/maps/planar";
import { snapToNeighborBorders } from "~/lib/maps/border-editor";
import { snapProvincesToBorderMultiRing } from "~/lib/maps/province-importer/alignment";
import type { ProvinceFeature } from "~/lib/maps/province-importer/types";
import { geometryAreaSqKm } from "~/lib/maps/geo-math";

const poly = (...ring: Position[]): Polygon => ({
  type: "Polygon",
  coordinates: [[...ring, ring[0]!]],
});

/** A 10 by 10 nation whose west side has points a little off the straight line, and a deep bay with a narrow mouth. */
const nation = poly(
  [0, 0],
  [10, 0],
  [10, 2],
  [10, 4],
  [10, 6],
  [10, 8],
  [10, 10],
  [5.01, 10],
  [6, 7],
  [4, 7],
  [5, 10],
  [0, 10],
  [0.01, 7],
  [0, 5],
  [0.008, 3]
);

/** A cut across the whole nation; the corners by the border are absorbed into it, a few hundredths of a percent. */
const south = poly([0, 5], [0.008, 3], [0, 0], [10, 0], [10, 5]);
const areaRatio = (after: Parameters<typeof geometryAreaSqKm>[0], before: Polygon) =>
  geometryAreaSqKm(after) / geometryAreaSqKm(before);

describe("snapping a region to the border it lies along", () => {
  it("keeps a straight cut from border to border", () => {
    for (const region of [south, poly([0, 0], [2, 0], [0.008, 3])])
      expect(areaRatio(snapToCountryBorderRing(region, nation), region)).toBeCloseTo(1, 2);
  });

  it("keeps it beside a neighbour too, as Save snaps to both", () => {
    const far = { id: "far", geometry: poly([1, 8], [2, 8], [2, 9]) };
    expect(areaRatio(snapToNeighborBorders(south, [far], nation, 0.015), south)).toBeCloseTo(1, 2);
    // The neighbour goes round three sides of the region; the region's straight side does not follow it
    const around = {
      id: "around",
      geometry: poly([0, 5], [10, 5], [10, 8], [9, 8], [9, 9], [0, 9]),
    };
    const cut = poly([0, 5], [10, 8], [10, 0], [0, 0]);
    expect(areaRatio(snapToNeighborBorders(cut, [around], nation, 0.015), cut)).toBeCloseTo(1, 2);
  });

  it("adds the border's points where the edge runs along it", () => {
    const west = poly([0, 0], [3, 0], [3, 10], [0, 10]);
    for (const { coordinates } of [
      snapToCountryBorderRing(west, nation),
      snapToNeighborBorders(west, [{ id: "far", geometry: poly([7, 1], [8, 1], [8, 2]) }], nation, 0.015),
    ])
      for (const point of [[0.01, 7], [0, 5], [0.008, 3]]) expect(coordinates[0]).toContainEqual(point); // prettier-ignore
  });

  it("does not follow the border into a bay whose mouth the edge crosses", () => {
    const north = poly([3, 6], [7, 6], [7, 10], [5.01, 10], [5, 10], [3, 10]);
    expect(snapToCountryBorderRing(north, nation).coordinates[0]).not.toContainEqual([4, 7]);
  });

  it("follows a coast that strays a little beyond the tolerance in one place", () => {
    const shore = [[0, 0], [2, 0.03], [4, 0], [6, 0.005], [8, 0]] as Position[]; // prettier-ignore
    const [from, ...rest] = shore;
    expect(runsAlong(rest.slice(0, -1), from!, rest.at(-1)!, 0.015)).toBe(true);
    // As much to one side as to the other is not along it
    expect(runsAlong([[2, 1], [6, -1]], [0, 0], [8, 0], 0.015)).toBe(false); // prettier-ignore
  });

  /** A coast along the equator, with points close by so that the way along it is the shorter one round the nation. */
  const coast = (...between: Position[]) =>
    poly([0, 0], [2, 0], ...between, [12, 0], [12, 5], [12, 10], [12, 25], [9, 25], [6, 25], [3, 25], [0, 25], [0, 15], [0, 10], [0, 5]); // prettier-ignore
  const spur = (tip: number) => coast([5, 0], [5, tip], [5.4, tip], [5.4, 0], [5.5, 0]);
  const longSide = poly([1, 0], [11, 0], [11, 5], [1, 5]);
  const strip = poly([1, 0], [2, 0], [5, 0], [5, 0.0117], [2, 0.0117], [1, 0.0117]);
  it.each([
    ["does not take in a peninsula beside a long edge", longSide, spur(-0.3)],
    ["does not lose the ground at a bay a long edge crosses", longSide, spur(0.3)],
    ["does not fold a strip narrower than the tolerance onto its coast", strip, coast()],
  ])("%s", (_what, region, nationByTheSea) => {
    const far = { id: "far", geometry: poly([5, 20], [6, 20], [6, 21]) };
    const saved = snapToNeighborBorders(region, [far], nationByTheSea, 0.015);
    const province = { included: true, geometry: region } as ProvinceFeature;
    const [imported] = snapProvincesToBorderMultiRing([province], nationByTheSea, 0.015);
    for (const after of [saved, imported!.geometry])
      expect(areaRatio(after, region)).toBeCloseTo(1, 4);
  });

  it("holds for an imported province too", () => {
    const province = { included: true, geometry: south } as ProvinceFeature;
    const [snapped] = snapProvincesToBorderMultiRing([province], nation, 0.02);
    expect(areaRatio(snapped!.geometry, south)).toBeCloseTo(1, 2);
  });
});
