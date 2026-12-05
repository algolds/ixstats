import type { Polygon } from "geojson";
import { lngNearShape, wrapGeometryLng, wrapLng } from "~/lib/maps/border-editor";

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
