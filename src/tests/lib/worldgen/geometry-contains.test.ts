/**
 * @jest-environment node
 *
 * Whether a point is inside a drawn GeoJSON shape, on the globe: edges take the short way round, so shapes across
 * 180° and rings round a pole contain what they are drawn around.
 */
import type { Geometry, Position } from "geojson";
import { geometryContains } from "~/lib/worldgen/land-mask";

const box = (west: number, south: number, east: number, north: number): Position[] => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
  [west, south],
];
const polygon = (...rings: Position[][]): Geometry => ({ type: "Polygon", coordinates: rings });
const inside = (geometry: Geometry, points: [number, number][]) =>
  points.map(([lng, lat]) => geometryContains(geometry, lng, lat));

describe("geometryContains", () => {
  it("knows a plain shape and its hole", () => {
    const shape = polygon(box(10, 0, 20, 10), box(14, 4, 16, 6));
    expect(
      inside(shape, [
        [12, 5],
        [15, 5],
        [25, 5],
        [12, 15],
        [-168, 5],
      ])
    ).toEqual([true, false, false, false, false]);
  });

  it("holds a shape across 180° from both sides and at the line, and not the far side of the world", () => {
    const shape = polygon(box(170, -10, -170, 0));
    expect(
      inside(shape, [
        [175, -5],
        [-175, -5],
        [180, -5],
        [-180, -5],
        [0, -5],
        [20, -5],
        [165, -5],
        [-165, -5],
      ])
    ).toEqual([true, true, true, true, false, false, false, false]);
  });

  it("cuts a hole that crosses the line", () => {
    const shape = polygon(box(160, -20, -160, 20), box(175, -5, -175, 5));
    expect(
      inside(shape, [
        [178, 0],
        [-178, 0],
        [180, 0],
        [-180, 0],
        [170, 0],
        [-170, 0],
        [178, 10],
      ])
    ).toEqual([false, false, false, false, true, true, true]);
  });

  it.each([1, -1])("holds the cap inside a ring round a pole (%s)", (side) => {
    const ring: Position[] = [0, 90, 180, -90, 0].map((lng) => [lng, 70 * side]);
    const withPole: Position[] = [
      [-180, 70 * side],
      [-60, 70 * side],
      [60, 70 * side],
      [180, 70 * side],
      [180, 90 * side],
      [-180, 90 * side],
      [-180, 70 * side],
    ];
    for (const shape of [polygon(ring), polygon(withPole)]) {
      expect(
        inside(shape, [
          [20, 80 * side],
          [-135, 89 * side],
          [180, 75 * side],
          [20, 60 * side],
          [20, -80 * side],
        ])
      ).toEqual([true, true, true, false, false]);
    }
  });

  it("holds every longitude of a whole-width band", () => {
    const shape = polygon(box(-180, -10, 180, 10));
    expect(
      inside(shape, [
        [-180, 0],
        [-90, 0],
        [0, 0],
        [180, 0],
        [0, 20],
      ])
    ).toEqual([true, true, true, true, false]);
  });

  it("holds any part of a MultiPolygon", () => {
    const shape: Geometry = {
      type: "MultiPolygon",
      coordinates: [[box(0, 0, 5, 5)], [box(175, 0, -175, 5)]],
    };
    expect(
      inside(shape, [
        [2, 2],
        [-178, 2],
        [90, 2],
      ])
    ).toEqual([true, true, false]);
  });

  it("is false for no shape, another kind of shape, and unusable rings", () => {
    const broken: Position[] = [
      [0, 0],
      [10, NaN],
      [10, 10],
      [0, 0],
    ];
    const shapes: Geometry[] = [
      polygon(),
      polygon([]),
      polygon(broken),
      { type: "MultiPolygon", coordinates: [] },
      { type: "LineString", coordinates: box(0, 0, 10, 10) },
    ];
    for (const shape of shapes) expect(geometryContains(shape, 5, 5)).toBe(false);
    expect(geometryContains(null, 5, 5)).toBe(false);
    expect(geometryContains(polygon(box(0, 0, 10, 10), broken), 5, 5)).toBe(true);
  });
});
