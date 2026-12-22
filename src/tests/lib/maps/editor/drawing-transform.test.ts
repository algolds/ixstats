/**
 * Pure tests for Step 4 (Transform): shared-pivot ghost math parity with `transformAreaPolygons`,
 * draft parsing/formatting, drag math (move/rotate/scale + Shift snapping), hit-testing and overlap checks.
 */
import type { FeatureCollection } from "geojson";
import {
  clipLineToMask,
  computeSelectionPivot,
  splitLineByPolygon,
  subtractLineFromArea,
  transformAreaPolygons,
  type LinearGeom,
  type Polygonal,
} from "~/lib/maps/editor/building-geom";
import {
  IDENTITY_TRANSFORM,
  INITIAL_TRANSFORM_DRAFT,
  applyMoveDrag,
  applyRotateDrag,
  applyScaleDrag,
  applyValuesToDraft,
  cursorForTransformHit,
  extractSelectedNations,
  findNationAtPoint,
  findOverlappingNeighbor,
  formatTransformDragChip,
  hitTestTransform,
  isIdentityTransform,
  normalizeAngleDeg,
  parseTransformDraft,
  resetTransformDraftValues,
  transformGhostItems,
  type TransformScreenLayout,
} from "~/lib/maps/editor/drawing/transform";

const box = (w: number, s: number, e: number, n: number): Polygonal => ({
  type: "Polygon",
  coordinates: [
    [
      [w, s],
      [e, s],
      [e, n],
      [w, n],
      [w, s],
    ],
  ],
});

const political: FeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { _id: "caphiria", _displayName: "Caphiria" },
      geometry: box(0, 0, 10, 10),
    },
    {
      type: "Feature",
      properties: { _id: "urcea", _displayName: "Urcea" },
      geometry: box(10, 0, 20, 10),
    },
    {
      type: "Feature",
      properties: { _id: "valen", _displayName: "Valen" },
      geometry: box(25, 0, 35, 10),
    },
  ],
};

describe("transform draft parsing and formatting", () => {
  it("parses editable draft strings safely and clamps to server bounds", () => {
    expect(parseTransformDraft(INITIAL_TRANSFORM_DRAFT)).toEqual(IDENTITY_TRANSFORM);
    expect(isIdentityTransform(IDENTITY_TRANSFORM)).toBe(true);

    const parsed = parseTransformDraft({
      ...INITIAL_TRANSFORM_DRAFT,
      translateLng: "250",
      translateLat: "-95",
      rotateDeg: "-",
      scalePct: "500",
    });
    expect(parsed).toEqual({
      translateLng: 180,
      translateLat: -85,
      rotateDeg: 0,
      scaleFactor: 4,
    });

    const minScale = parseTransformDraft({ ...INITIAL_TRANSFORM_DRAFT, scalePct: "10" });
    expect(minScale.scaleFactor).toBe(0.25);
  });

  it("formats numeric values back into draft strings without -0 and resets cleanly", () => {
    const draft = applyValuesToDraft(
      { ...INITIAL_TRANSFORM_DRAFT, selected: ["caphiria"], allowOverlap: true },
      { translateLng: -0.0001, translateLat: 4.567, rotateDeg: -15.24, scaleFactor: 1.256 }
    );
    expect(draft.translateLng).toBe("0");
    expect(draft.translateLat).toBe("4.57");
    expect(draft.rotateDeg).toBe("-15.2");
    expect(draft.scalePct).toBe("125.6");
    expect(draft.selected).toEqual(["caphiria"]);
    expect(draft.allowOverlap).toBe(true);

    const reset = resetTransformDraftValues(draft);
    expect(reset.translateLng).toBe("0");
    expect(reset.scalePct).toBe("100");
    expect(reset.selected).toEqual(["caphiria"]);
    expect(reset.allowOverlap).toBe(true);
  });

  it("normalizes angles into (-180, 180]", () => {
    expect(normalizeAngleDeg(270)).toBe(-90);
    expect(normalizeAngleDeg(-270)).toBe(90);
    expect(normalizeAngleDeg(180)).toBe(180);
    expect(normalizeAngleDeg(-180)).toBe(-180);
    expect(normalizeAngleDeg(360)).toBe(0);
  });
});

describe("ghost geometry parity with server transformAreaPolygons", () => {
  it("transforms multiple nations around one shared pivot identically to transformAreaPolygons", () => {
    const items = extractSelectedNations(political, ["caphiria", "urcea"]);
    expect(items).toHaveLength(2);

    const values = { translateLng: 5, translateLat: -3, rotateDeg: 30, scaleFactor: 1.2 };
    const pivot = computeSelectionPivot(items)!;
    const ghost = transformGhostItems(items, values, pivot)!;
    const server = transformAreaPolygons(
      items.map((item) => ({ id: item.featureId, geometry: item.geometry })),
      { ...values, pivot }
    );

    expect(ghost.outOfBounds).toBe(false);
    expect(ghost.ghostCenter).toEqual([pivot[0] + 5, pivot[1] - 3]);
    expect(ghost.items[0]!.geometry).toEqual(server[0]!.geometry);
    expect(ghost.items[1]!.geometry).toEqual(server[1]!.geometry);
  });

  it("flags out-of-bounds when transformed borders exceed ±85° latitude", () => {
    const items = extractSelectedNations(political, ["caphiria"]);
    const ghost = transformGhostItems(items, {
      translateLng: 0,
      translateLat: 80,
      rotateDeg: 0,
      scaleFactor: 1,
    })!;
    expect(ghost.outOfBounds).toBe(true);
  });

  it("detects overlap with unselected neighbors and ignores selected nations", () => {
    const items = extractSelectedNations(political, ["caphiria"]);
    const clear = transformGhostItems(items, {
      translateLng: 0,
      translateLat: 15,
      rotateDeg: 0,
      scaleFactor: 1,
    })!;
    expect(findOverlappingNeighbor(clear.items, political, ["caphiria"])).toBeNull();

    const hitsValen = transformGhostItems(items, {
      translateLng: 20,
      translateLat: 0,
      rotateDeg: 0,
      scaleFactor: 1,
    })!;
    expect(findOverlappingNeighbor(hitsValen.items, political, ["caphiria"])).toBe("Valen");
    expect(findOverlappingNeighbor(hitsValen.items, political, ["caphiria", "valen"])).toBeNull();
  });

  it("finds a nation at a point via GeoJSON fallback", () => {
    expect(findNationAtPoint(political, [15, 5])).toEqual({
      featureId: "urcea",
      displayName: "Urcea",
    });
    expect(findNationAtPoint(political, [-20, 5])).toBeNull();
  });

  it("finds a nation stored across the seam only where it really is", () => {
    const seam: typeof political = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { _id: "seam", _displayName: "Seam" },
          // Written 175 → -175: ten degrees wide around the antimeridian.
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [175, 0],
                [-175, 0],
                [-175, 10],
                [175, 10],
                [175, 0],
              ],
            ],
          },
        },
      ],
    };
    expect(findNationAtPoint(seam, [178, 5])?.displayName).toBe("Seam");
    expect(findNationAtPoint(seam, [-178, 5])?.displayName).toBe("Seam");
    expect(findNationAtPoint(seam, [0, 5])).toBeNull();
  });
});

describe("drag math, hit-testing and readouts", () => {
  it("moves freely or axis-locked with Shift", () => {
    const free = applyMoveDrag(IDENTITY_TRANSFORM, [0, 0], [6, 2], false);
    expect(free.translateLng).toBe(6);
    expect(free.translateLat).toBe(2);

    const locked = applyMoveDrag(IDENTITY_TRANSFORM, [0, 0], [6, 2], true);
    expect(locked.translateLng).toBe(6);
    expect(locked.translateLat).toBe(0);
  });

  it("rotates counter-clockwise in geo space when dragged counter-clockwise on screen, with Shift 15° snap", () => {
    // Center (100, 100); handle starts directly above (100, 50); dragging left to (50, 100) is -90° screen = +90° geo CCW
    const ccw = applyRotateDrag(
      IDENTITY_TRANSFORM,
      { x: 100, y: 100 },
      { x: 100, y: 50 },
      { x: 50, y: 100 },
      false
    );
    expect(ccw.rotateDeg).toBeCloseTo(90, 5);

    const snapped = applyRotateDrag(
      IDENTITY_TRANSFORM,
      { x: 100, y: 100 },
      { x: 100, y: 50 },
      { x: 88, y: 52 },
      true
    );
    expect(snapped.rotateDeg % 15).toBe(0);
  });

  it("scales proportionally from center, clamps to 25%..400%, and snaps to 5% with Shift", () => {
    const doubled = applyScaleDrag(
      IDENTITY_TRANSFORM,
      { x: 100, y: 100 },
      { x: 150, y: 100 },
      { x: 200, y: 100 },
      false
    );
    expect(doubled.scaleFactor).toBeCloseTo(2, 5);

    const clamped = applyScaleDrag(
      IDENTITY_TRANSFORM,
      { x: 100, y: 100 },
      { x: 110, y: 100 },
      { x: 600, y: 100 },
      false
    );
    expect(clamped.scaleFactor).toBe(4);

    const snapped = applyScaleDrag(
      IDENTITY_TRANSFORM,
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 213, y: 100 },
      true
    );
    expect(snapped.scaleFactor).toBeCloseTo(1.15, 5);
  });

  it("prioritizes corners, then rotate handle, then inside ghost, and picks matching cursors", () => {
    const ring = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    const layout: TransformScreenLayout = {
      corners: ring,
      rotate: { x: 50, y: -28 },
      rings: [ring],
    };

    const nw = hitTestTransform({ x: 2, y: 2 }, layout);
    expect(nw).toEqual({ type: "corner", index: 0 });
    expect(cursorForTransformHit(nw, false)).toBe("nwse-resize");

    const ne = hitTestTransform({ x: 99, y: 2 }, layout);
    expect(ne).toEqual({ type: "corner", index: 1 });
    expect(cursorForTransformHit(ne, false)).toBe("nesw-resize");

    const rot = hitTestTransform({ x: 50, y: -26 }, layout);
    expect(rot).toEqual({ type: "rotate" });
    expect(cursorForTransformHit(rot, false)).toBe("grab");

    const inside = hitTestTransform({ x: 50, y: 50 }, layout);
    expect(inside).toEqual({ type: "inside" });
    expect(cursorForTransformHit(inside, false)).toBe("move");

    expect(hitTestTransform({ x: 200, y: 200 }, layout)).toEqual({ type: "none" });
    expect(cursorForTransformHit({ type: "none" }, true)).toBe("pointer");
    expect(cursorForTransformHit({ type: "none" }, false)).toBe("");
  });

  it("formats live drag chips for move, rotate and scale", () => {
    const values = { translateLng: 4.5, translateLat: -1.25, rotateDeg: 30, scaleFactor: 1.5 };
    expect(formatTransformDragChip("inside", values)).toBe("+4.5° E · -1.25° N");
    expect(formatTransformDragChip("rotate", values)).toBe("+30°");
    expect(formatTransformDragChip("corner", values)).toBe("150%");
  });

  it("excludes interior holes (enclaves) from inside hit-testing", () => {
    const outer = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    const hole = [
      { x: 30, y: 30 },
      { x: 70, y: 30 },
      { x: 70, y: 70 },
      { x: 30, y: 70 },
    ];
    const layout: TransformScreenLayout = {
      corners: outer,
      rotate: { x: 50, y: -28 },
      rings: [outer],
      polygons: [{ outer, holes: [hole] }],
    };
    expect(hitTestTransform({ x: 50, y: 50 }, layout)).toEqual({ type: "none" });
    expect(hitTestTransform({ x: 15, y: 15 }, layout)).toEqual({ type: "inside" });
  });

  it("uses circular mean pivot for seam-split MultiPolygons and detects cross-seam overlap", () => {
    const seamNation: Polygonal = {
      type: "MultiPolygon",
      coordinates: [
        [
          [
            [175, 0],
            [180, 0],
            [180, 10],
            [175, 10],
            [175, 0],
          ],
        ],
        [
          [
            [-180, 0],
            [-175, 0],
            [-175, 10],
            [-180, 10],
            [-180, 0],
          ],
        ],
      ],
    };
    const pivot = computeSelectionPivot([{ geometry: seamNation }])!;
    expect(Math.abs(pivot[0])).toBeGreaterThan(175);
    expect(pivot[1]).toBeCloseTo(5, 1);

    // Dragging an eastern nation (+15° E from 170..178 -> 185..193) onto a western neighbor (-176..-168)
    const seamWorld: FeatureCollection = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { _id: "east", _displayName: "Eastia" },
          geometry: box(170, 0, 178, 10),
        },
        {
          type: "Feature",
          properties: { _id: "west", _displayName: "Westia" },
          geometry: box(-176, 0, -168, 10),
        },
      ],
    };
    const eastItems = extractSelectedNations(seamWorld, ["east"]);
    const moved = transformGhostItems(eastItems, {
      translateLng: 15,
      translateLat: 0,
      rotateDeg: 0,
      scaleFactor: 1,
    })!;
    expect(findOverlappingNeighbor(moved.items, seamWorld, ["east"])).toBe("Westia");
  });

  it("splitLineByPolygon matches paired clipLineToMask and subtractLineFromArea in one pass", () => {
    const mask = box(0, 0, 10, 10);
    const river: LinearGeom = {
      type: "LineString",
      coordinates: [
        [-5, 5],
        [5, 5],
        [15, 5],
      ],
    };
    const split = splitLineByPolygon(river, mask);
    expect(split.inside).toEqual(clipLineToMask(river, mask));
    expect(split.outside).toEqual(subtractLineFromArea(river, mask));
  });
});
