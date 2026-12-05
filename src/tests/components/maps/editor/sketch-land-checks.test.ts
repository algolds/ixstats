/**
 * The drawing bar's land warnings: a nation border running into the sea, a new continent touching claimed land.
 */
jest.mock("~/trpc/react", () => ({ api: {} }));
jest.mock("~/hooks/useMapLayerData", () => ({ useDecodedMapLayers: jest.fn() }));

import type { FeatureCollection, Polygon } from "geojson";
import { borderAtSea, touchesClaimed } from "~/components/maps/editor/building/useSketchSnapping";
import type { Pt } from "~/lib/maps/editor/drawing/sketch";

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
const fc = (...features: { geometry: Polygon; properties?: object }[]): FeatureCollection => ({
  type: "FeatureCollection",
  features: features.map((f) => ({
    type: "Feature",
    properties: f.properties ?? {},
    geometry: f.geometry,
  })),
});
const square = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

it("warns when a border runs into the sea, not when it stays on land (including unwrapped copies)", () => {
  const land = fc({ geometry: rect(0, 0, 20, 20) });
  expect(borderAtSea(square(2, 2, 10, 10), land)).toBe(false);
  expect(borderAtSea(square(362, 2, 370, 10), land)).toBe(false);
  expect(borderAtSea(square(15, 2, 30, 10), land)).toBe(true);
  // a realm with no land yet keeps borders as drawn: nothing to warn about
  expect(borderAtSea(square(15, 2, 30, 10), fc())).toBe(false);
});

it("warns when an area overlaps a claimed nation, not an unclaimed one", () => {
  const political = fc(
    { geometry: rect(0, 0, 10, 10), properties: { _countryId: "c_1" } },
    { geometry: rect(20, 0, 30, 10), properties: {} }
  );
  expect(touchesClaimed(square(5, 5, 15, 15), political)).toBe(true);
  expect(touchesClaimed(square(22, 2, 28, 8), political)).toBe(false);
  expect(touchesClaimed(square(40, 40, 50, 50), political)).toBe(false);
});
