/**
 * The editor's tools in a nation across 180°, stored as a ring that jumps there: it is framed, snapped to, filled with
 * provinces and searched for gaps on its own ground, not on a strip round the world. Elsewhere nothing changes.
 */
import { renderHook } from "@testing-library/react";
import type { MultiPolygon, Polygon, Position } from "geojson";
import { useMapEditorBulkOps } from "~/hooks/map-editor/useMapEditorBulkOps";
import { snapPointToGeometries } from "~/lib/maps/border-editor";
import { splitAtSeam } from "~/lib/maps/editor/building-geom-ops";
import { frameBox } from "~/lib/maps/editor/frame-box";
import { shapeIssues } from "~/lib/maps/editor/shape-issues";
import { generateProvinces } from "~/lib/maps/province-generator";
import { polygonPlanarArea } from "~/lib/maps/ring-assembly";

const box = (w: number, s: number, e: number, n: number): Polygon => ({
  type: "Polygon",
  coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]], // prettier-ignore
});
/** 170 to -178, as the ring jumps in the database. */
const NATION = box(170, 0, -178, 10);
const PARTS: MultiPolygon = {
  type: "MultiPolygon",
  coordinates: [box(170, 0, 180, 10).coordinates, box(-180, 0, -178, 10).coordinates],
};
/** Planar square degrees of shapes that stay within ±180°. */
const total = (shapes: (Polygon | MultiPolygon)[]) =>
  shapes
    .flatMap((shape) => (shape.type === "Polygon" ? [shape.coordinates] : shape.coordinates))
    .reduce((sum, rings) => sum + polygonPlanarArea(rings), 0);

describe("the box a shape is shown in", () => {
  it.each([
    ["a jumping ring", [NATION]],
    ["its parts", [PARTS]],
    ["several shapes", [box(170, 0, 180, 10), box(-180, 0, -178, 10)]],
    ["a route and a city", [{ type: "LineString", coordinates: [[170, 0], [-179, 10]] }, { type: "Point", coordinates: [-178, 4] }]], // prettier-ignore
  ] as const)("goes over the short side across 180°, for %s", (_form, shapes) => {
    const [west, south, east, north] = frameBox([...shapes])!;
    expect([east - west, south, north]).toEqual([12, 0, 10]);
    expect(((west % 360) + 360) % 360).toBe(170);
  });

  it("stays the plain box elsewhere, for a nation wider than half the world too", () => {
    expect(frameBox([box(10, 0, 20, 10)])).toEqual([10, 0, 20, 10]);
    const wide = [box(-100, 0, 0, 1), box(0, 0, 100, 1), box(140, 0, 160, 1)];
    expect(frameBox(wide)).toEqual([-100, 0, 160, 1]);
    expect(frameBox([])).toBeNull();
  });
});

describe("the box of a band round a pole", () => {
  it.each([
    ["drawn as a box", box(-180, -90, 180, -70)],
    ["with points along one side", { type: "Polygon", coordinates: [[[-180, 70], [0, 70], [180, 70], [180, 90], [-180, 90], [-180, 70]]] }], // prettier-ignore
  ] as const)("is as wide as the map, %s", (_form, band) => {
    const [west, , east] = frameBox([band])!;
    expect([west, east]).toEqual([-180, 180]);
  });
});

describe("where a draft's problem is shown", () => {
  it("is over the short side for pieces either side of 180°", () => {
    const [overlap] = shapeIssues(PARTS, [{ featureId: "n", name: "Next", geometry: PARTS }]);
    expect(overlap).toMatchObject({ kind: "overlap", bbox: [170, 0, 182, 10] });
  });
});

describe("drawing beside a border across 180°", () => {
  it("snaps to the border on both sides, also where the map counts on past 180", () => {
    for (const nation of [NATION, PARTS]) {
      expect(snapPointToGeometries([175, 0.01], [nation])).toEqual([175, 0]);
      expect(snapPointToGeometries([181, 0.01], [nation])).toEqual([181, 0]);
      expect(snapPointToGeometries([-179, 0.01], [nation])).toEqual([-179, 0]);
    }
  });

  it("leaves a point on the far side of the world alone", () => {
    const far: Position = [0, 0.01];
    expect(snapPointToGeometries(far, [NATION])).toBe(far);
  });

  it("reads a sliver on 180° as nothing, not as a line round the world", () => {
    const sliver = box(179.9999999, 12, -179.9999999, 12.0001).coordinates;
    const nation = { type: "MultiPolygon" as const, coordinates: [box(170, 0, 175, 5).coordinates, sliver] }; // prettier-ignore
    expect(splitAtSeam(nation).coordinates).toEqual([box(170, 0, 175, 5).coordinates]);
    const band = box(-180, -90, 180, -70);
    expect(splitAtSeam(band)).toEqual({ type: "MultiPolygon", coordinates: [band.coordinates] });
  });
});

describe("filling a nation across 180°", () => {
  it("cuts every province from the nation's own ground", () => {
    const provinces = generateProvinces(NATION, 6, { seed: 42 });
    expect(provinces).toHaveLength(6);
    expect(total(provinces)).toBeCloseTo(120, 6);
    const [west, , east] = frameBox(provinces)!;
    expect([west, east]).toEqual([170, 182]);
  });

  it("finds only the ground its regions leave", () => {
    const regions = [{ geometry: box(170, 0, 179, 10) }];
    const { result } = renderHook(() =>
      useMapEditorBulkOps({
        countryGeo: {
          featureId: "n1",
          displayName: "Nation",
          geometry: { ...NATION },
          centroid: null,
          bbox: null,
          areaSqKm: null,
          country: null,
        },
        features: { subdivisions: regions },
        allFeatures: [],
        selectedIds: new Set(),
        selectedFeature: null,
        showGaps: true,
        writer: {
          deleteFeatureById: jest.fn(),
          recreateFeature: jest.fn(),
          applyAction: jest.fn(),
        },
        afterWrite: jest.fn(),
        setMutationError: jest.fn(),
        resetForm: jest.fn(),
        clearMultiSelect: jest.fn(),
        updatePointCoordinates: jest.fn(),
      })
    );
    const gaps = result.current.gapFeatures!.features.map((f) => f.geometry as Polygon);
    expect(total(gaps)).toBeCloseTo(30, 6);
  });
});
