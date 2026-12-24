/**
 * The drawing engine's sketch model: points stay continuous across ±180° while drawing and are split there only when
 * saved; edits, transforms, readouts, freehand thinning and the quick-area blob.
 */
import {
  blobRing,
  crossesSeam,
  edgeMidpoints,
  formatReadout,
  hitTest,
  insertAt,
  removeAt,
  rotateScale,
  simplifyStroke,
  sketchArea,
  sketchLine,
  sketchStats,
  snapAngle,
  type Pt,
  type ScreenLayout,
} from "~/lib/maps/editor/drawing/sketch";
import { EARTH_RADIUS_KM, unwrapNear } from "~/lib/maps/planet";

const square: Pt[] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];

describe("the ±180° seam", () => {
  it("unwraps a click next to the previous point", () => {
    expect(unwrapNear(-175, 178)).toBe(185);
    expect(unwrapNear(175, -178)).toBe(-185);
    expect(unwrapNear(20, 10)).toBe(20);
    expect(unwrapNear(20, undefined)).toBe(20);
  });

  it("saves a shape drawn on another world copy inside ±180°", () => {
    const area = sketchArea(square.map(([x, y]) => [x + 360, y] as Pt));
    expect(area).toEqual({ type: "Polygon", coordinates: [[...square, square[0]]] });
  });

  it("splits an area that straddles the seam into two parts, both inside ±180°", () => {
    const straddle: Pt[] = [
      [170, -5],
      [190, -5],
      [190, 5],
      [170, 5],
    ];
    const area = sketchArea(straddle);
    expect(area?.type).toBe("MultiPolygon");
    const lngs = (area as { coordinates: number[][][][] }).coordinates.flat(2).map((p) => p[0]!);
    expect(Math.min(...lngs)).toBeGreaterThanOrEqual(-180);
    expect(Math.max(...lngs)).toBeLessThanOrEqual(180);
    expect(lngs).toContain(180);
    expect(lngs).toContain(-170);
  });

  it("refuses a line across the seam", () => {
    const line: Pt[] = [
      [175, 0],
      [185, 0],
    ];
    expect(crossesSeam(line)).toBe(true);
    expect(sketchLine(line)).toBeNull();
    expect(
      sketchLine([
        [0, 0],
        [5, 5],
      ])
    ).toEqual({
      type: "LineString",
      coordinates: [
        [0, 0],
        [5, 5],
      ],
    });
  });
});

describe("editing points", () => {
  it("offers a midpoint on every edge of a polygon, closing edge included, with its insert index", () => {
    const mids = edgeMidpoints(square, "polygon");
    expect(mids).toHaveLength(4);
    expect(mids[3]).toEqual({ index: 4, at: [0, 5] });
    expect(edgeMidpoints(square, "line")).toHaveLength(3);
    expect(insertAt(square, 1, [5, 0])[1]).toEqual([5, 0]);
    expect(removeAt(square, 0)).toHaveLength(3);
  });

  it("rotates a quarter turn and scales about the centre", () => {
    const [p] = rotateScale([[1, 0]], [0, 0], Math.PI / 2);
    expect(p![0]).toBeCloseTo(0);
    expect(p![1]).toBeCloseTo(1);
    expect(rotateScale([[2, 0]], [0, 0], 0, 2)[0]![0]).toBeCloseTo(4);
  });
});

describe("readouts", () => {
  it("measures a polygon's area and the edge to the cursor on the realm's planet", () => {
    const stats = sketchStats(square, "polygon", EARTH_RADIUS_KM, [20, 10]);
    expect(stats.areaKm2).toBeGreaterThan(1.1e6);
    expect(stats.areaKm2).toBeLessThan(1.3e6);
    expect(stats.edgeKm).toBeCloseTo(2190, -2);
    expect(sketchStats(square, "polygon", EARTH_RADIUS_KM / 2).areaKm2).toBeCloseTo(
      stats.areaKm2 / 4,
      -2
    );
    expect(stats.crossing).toBe(false);
  });

  it("flags a bow-tie as crossing itself, but not duplicate consecutive or closing vertices", () => {
    const bowTie: Pt[] = [
      [0, 0],
      [10, 10],
      [10, 0],
      [0, 10],
    ];
    expect(sketchStats(bowTie, "polygon", EARTH_RADIUS_KM).crossing).toBe(true);
    expect(sketchStats([...square, square[0]!], "polygon", EARTH_RADIUS_KM).crossing).toBe(false);
    expect(
      sketchStats(
        [square[0]!, square[1]!, square[1]!, square[2]!, square[3]!],
        "polygon",
        EARTH_RADIUS_KM
      ).crossing
    ).toBe(false);
  });
});

describe("freehand and straight edges", () => {
  it("thins a stroke to its corners", () => {
    const stroke = Array.from({ length: 50 }, (_, i) => ({ x: i, y: i < 25 ? 0 : i - 25 }));
    const thin = simplifyStroke(stroke);
    expect(thin.length).toBeLessThan(6);
    expect(thin[0]).toEqual({ x: 0, y: 0 });
    expect(thin.at(-1)).toEqual({ x: 49, y: 24 });
  });

  it("locks an edge to 15° steps, keeping its length", () => {
    const p = snapAngle({ x: 0, y: 0 }, { x: 10, y: 1 });
    expect(p.y).toBeCloseTo(0);
    expect(p.x).toBeCloseTo(Math.hypot(10, 1));
  });
});

describe("the quick-area blob", () => {
  it("is irregular, repeatable for a seed, and keeps short of the poles", () => {
    const a = blobRing([0, 0], 750, EARTH_RADIUS_KM, 3);
    expect(a).toHaveLength(14);
    expect(blobRing([0, 0], 750, EARTH_RADIUS_KM, 3)).toEqual(a);
    const radii = a.map(([x, y]) => Math.hypot(x, y));
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(0.5);
    expect(
      Math.max(...blobRing([0, 84], 750, EARTH_RADIUS_KM).map(([, lat]) => lat))
    ).toBeLessThanOrEqual(85);
  });
});

describe("what the pointer is over", () => {
  const ring = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ];
  const layout: ScreenLayout = {
    vertices: ring,
    mids: [{ index: 1, at: [5, 0], screen: { x: 50, y: 0 } }],
    corners: ring,
    rotate: { x: 50, y: -28 },
    ring,
  };

  it("prefers a point, then a box handle, a midpoint, then the inside", () => {
    expect(hitTest({ x: 3, y: 2 }, layout)).toEqual({ type: "vertex", index: 0 });
    expect(hitTest({ x: 50, y: -26 }, layout)).toEqual({ type: "rotate" });
    expect(hitTest({ x: 52, y: 2 }, layout)).toEqual({ type: "mid", index: 1, at: [5, 0] });
    expect(hitTest({ x: 40, y: 60 }, layout)).toEqual({ type: "inside" });
    expect(hitTest({ x: 200, y: 60 }, layout)).toEqual({ type: "none" });
    expect(hitTest({ x: 40, y: 60 }, { ...layout, ring: null })).toEqual({ type: "none" });
  });

  it("reads out area and the edge being drawn, or a line's length", () => {
    const stats = { areaKm2: 1234.4, lengthKm: 0, edgeKm: 56.7, crossing: false };
    expect(formatReadout(stats, "polygon")).toBe("1,234 km² · edge 57 km");
    expect(formatReadout({ ...stats, areaKm2: 0, lengthKm: 900, edgeKm: null }, "line")).toBe(
      "900 km long"
    );
  });
});
