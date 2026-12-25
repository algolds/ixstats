/**
 * @jest-environment node
 *
 * Whether a point is inside a drawn GeoJSON shape, on the globe: edges take the short way round, so shapes across
 * 180° and rings round a pole contain what they are drawn around. And which pixel marking a shape too small for any
 * pixel centre makes land.
 */
import type { Geometry, Position } from "geojson";
import {
  geometryContains,
  markPolygons,
  rasterizeLandMask,
  type LandMask,
} from "~/lib/worldgen/land-mask";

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

  it.each([1, -1])("holds a pin on the pole itself inside a cap (%s)", (side) => {
    const ring: Position[] = [0, 90, 180, -90, 0].map((lng) => [lng, 70 * side]);
    expect(
      inside(polygon(ring), [
        [20, 90 * side],
        [20, -90 * side],
      ])
    ).toEqual([true, false]);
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

describe("markPolygons", () => {
  /** The pixels marked for these shapes on a 36 × 18 mask (10° pixels). */
  function marked(...geometries: Geometry[]): number[] {
    const mask: LandMask = rasterizeLandMask({}, 36);
    markPolygons(mask, {
      type: "FeatureCollection",
      features: geometries.map((geometry) => ({ type: "Feature", properties: {}, geometry })),
    });
    return Array.from(mask.land.keys()).filter((pixel) => mask.land[pixel] === 1);
  }
  const pixel = (column: number, row: number) => row * 36 + column;

  it("marks an island of any size", () => {
    expect(marked(polygon(box(1, 1, 1.00001, 1.00001)))).toEqual([pixel(18, 8)]);
  });

  it("marks a figure eight, whose lobes the fill both paints", () => {
    const eight: Position[] = [
      [1, 1],
      [2, 2],
      [2, 1],
      [1, 2],
      [1, 1],
    ];
    expect(marked(polygon(eight))).toEqual([pixel(18, 8)]);
  });

  it("marks nothing for a line out and back between two points", () => {
    expect(
      marked(
        polygon([
          [1, 1],
          [5, 3],
          [1, 1],
        ])
      )
    ).toEqual([]);
  });

  it("marks the last column for a shape at 180, and the first for one at -180", () => {
    expect(marked(polygon(box(180, 1, 179.99, 1.01)))).toEqual([pixel(35, 8)]);
    expect(marked(polygon(box(-180, 1, -179.99, 1.01)))).toEqual([pixel(0, 8)]);
  });

  it("marks nothing for a line, a point, or a ring the fill would not take", () => {
    const line: Position[] = [
      [1.1, 1.1],
      [2.3, 2.3],
      [3.5, 3.5],
      [1.1, 1.1],
    ];
    const broken: Position[] = [
      [0, 0],
      [10, NaN],
      [10, 10],
      [0, 0],
    ];
    const shapes: Geometry[] = [
      polygon(line),
      polygon([
        [5, 5],
        [6, 5],
        [5, 5],
      ]),
      polygon([
        [5, 5],
        [5, 5],
        [5, 5],
      ]),
      polygon([
        [5, 5],
        [6, 6],
      ]),
      polygon(broken),
    ];
    expect(marked(...shapes)).toEqual([]);
  });
});
