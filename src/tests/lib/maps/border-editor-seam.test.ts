import type { Polygon, Position } from "geojson";
import {
  continuousCopy,
  lngNearShape,
  unwrapSeamRings,
  wrapGeometryLng,
  wrapLng,
} from "~/lib/maps/border-editor";
import { ringAreaSqKm, unwrapRingLng } from "~/lib/maps/planet";

/** A nation hugging the seam from the west: 170°..179.5°. */
const nearSeam: Polygon = {
  type: "Polygon",
  coordinates: [
    [
      [170, 0],
      [179.5, 0],
      [179.5, 5],
      [170, 5],
      [170, 0],
    ],
  ],
};

describe("border editing across ±180°", () => {
  it("puts a pointer on a world copy back on the shape", () => {
    // MapLibre reports the copy one turn east as lng + 360
    expect(lngNearShape(175 + 360, nearSeam)).toBe(175);
    expect(lngNearShape(175 - 720, nearSeam)).toBe(175);
  });

  it("keeps a drag past the seam continuous while editing", () => {
    expect(lngNearShape(181, nearSeam)).toBe(181);
  });

  it("saves every vertex inside ±180°, and leaves an in-range shape untouched", () => {
    expect(wrapLng(181)).toBe(-179);
    expect(wrapLng(-181)).toBe(179);
    expect(wrapLng(180)).toBe(180);
    expect(wrapGeometryLng(nearSeam)).toBe(nearSeam);

    const dragged: Polygon = {
      type: "Polygon",
      coordinates: [nearSeam.coordinates[0]!.map(([lng, lat], i) => [i === 1 ? 181 : lng!, lat!])],
    };
    const saved = wrapGeometryLng(dragged);
    expect(saved.coordinates[0]![1]).toEqual([-179, 0]);
    expect(saved.coordinates.flat().every(([lng]) => lng! >= -180 && lng! <= 180)).toBe(true);
  });
});

/** A 2°×2° square stored the way seam-crossing nations are: 179° → -179° inside one ring. */
const storedAcrossSeam: Polygon = {
  type: "Polygon",
  coordinates: [
    [
      [179, 0],
      [-179, 0],
      [-179, 2],
      [179, 2],
      [179, 0],
    ],
  ],
};
/** Antarctica-style cap: the ring runs all the way round the pole. */
const polarCap: Position[] = [
  [-180, -60],
  [-90, -60],
  [0, -60],
  [90, -60],
  [180, -60],
  [180, -90],
  [-180, -90],
  [-180, -60],
];

describe("nations stored across ±180°", () => {
  it("draws a ring that jumps the seam as one continuous shape", () => {
    const drawn = unwrapSeamRings(storedAcrossSeam);
    expect(drawn.coordinates[0]!.map(([lng]) => lng)).toEqual([179, 181, 181, 179, 179]);
    expect(unwrapSeamRings(nearSeam)).toBe(nearSeam);
    expect(wrapGeometryLng(drawn).coordinates).toEqual(storedAcrossSeam.coordinates);
  });

  it("leaves a ring round a pole as it is", () => {
    expect(unwrapRingLng(polarCap)).toBe(polarCap);
  });

  it("measures a seam ring as its 2°×2° square, not most of the globe", () => {
    const continuous = unwrapSeamRings(storedAcrossSeam).coordinates[0]!;
    expect(ringAreaSqKm(storedAcrossSeam.coordinates[0]!)).toBeCloseTo(ringAreaSqKm(continuous), 6);
    expect(ringAreaSqKm(storedAcrossSeam.coordinates[0]!)).toBeLessThan(60_000);
  });
});

describe("measuring a nation across ±180°", () => {
  it("brings an island group on both sides of the seam together, and leaves a wide nation spread", () => {
    const sq = (w: number): Position[][] => [
      [
        [w, 0],
        [w + 1, 0],
        [w + 1, 1],
        [w, 1],
        [w, 0],
      ],
    ];
    const islands = { type: "MultiPolygon" as const, coordinates: [sq(176), sq(-179)] };
    expect(continuousCopy(islands).coordinates[1]![0]![0]).toEqual([181, 0]);
    const wide = { type: "MultiPolygon" as const, coordinates: [sq(-80), sq(100)] };
    expect(continuousCopy(wide)).toBe(wide);
  });
});
