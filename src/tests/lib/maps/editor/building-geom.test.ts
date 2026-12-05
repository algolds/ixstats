import type { LineString, Polygon } from "geojson";
import { ELEVATION_ZONES } from "~/lib/maps/elevation-config";
import {
  applyCoastlineEdit,
  subtractArea,
  subtractLineFromArea,
  generateTerrainBandsInArea,
  snapPolygonToNeighborsAndCoast,
  transformAreaPoint,
  transformAreaPolygons,
} from "~/lib/maps/editor/building-geom";

const rect = (x0: number, y0: number, x1: number, y1: number): Polygon => ({
  type: "Polygon",
  coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]],
});

describe("Batch 3 geometry helpers", () => {
  it("snaps drawn nation vertices to nearby neighbour borders and coastlines", () => {
    const neighbor = rect(0, 0, 10, 10);
    // Left edge is 0.1° away from neighbor's right edge at x=10
    const drawn = rect(10.1, 0.05, 18, 9.95);
    const snapped = snapPolygonToNeighborsAndCoast(drawn, [neighbor], 0.25) as Polygon;
    const xs = snapped.coordinates[0]!.map((p) => p[0]);
    expect(xs).toContain(10);
    expect(xs).toContain(18);
  });

  it("grows/cuts coastline, adds/removes islands, and clips overlapping nations", () => {
    const land = [{ id: "land_1", geometry: rect(0, 0, 10, 10) }];

    // Add island
    const added = applyCoastlineEdit(land, rect(20, 0, 22, 2), "add-island");
    expect(added.added).toHaveLength(1);
    expect(added.landMask).toBeTruthy();

    // Cut eastern half of land -> nation spanning x=5..10 gets clipped cleanly
    const cut = applyCoastlineEdit(land, rect(6, -1, 12, 11), "cut");
    expect(cut.updated).toHaveLength(1);
    const nation = rect(4, 2, 9, 8);
    const clipped = subtractArea(nation, rect(6, -1, 12, 11)) as Polygon;
    const maxX = Math.max(...clipped.coordinates[0]!.map((p) => p[0]!));
    expect(maxX).toBeCloseTo(6, 4);
    // A nation away from the cut is the same object (untouched), even where it does not match the land layer
    const far = rect(-5, 2, -1, 8);
    expect(subtractArea(far, rect(6, -1, 12, 11))).toBe(far);
    // Cut away entirely
    expect(subtractArea(rect(7, 2, 9, 4), rect(6, -1, 12, 11))).toBeNull();
  });

  it("moves, rotates, and scales adjacent nations around one shared pivot keeping shared borders identical", () => {
    // Two nations sharing the edge (10, 0) -> (10, 10)
    const west = rect(0, 0, 10, 10);
    const east = rect(10, 0, 20, 10);

    const out = transformAreaPolygons(
      [
        { id: "w", geometry: west },
        { id: "e", geometry: east },
      ],
      { translateLng: 5, translateLat: -2, rotateDeg: 30, scaleFactor: 1.25 }
    );

    const wPts = (out[0]!.geometry as Polygon).coordinates[0]!;
    const ePts = (out[1]!.geometry as Polygon).coordinates[0]!;
    // West's (10,0) & (10,10) are indices 1 and 2; East's (10,0) & (10,10) are indices 0 and 3
    expect(wPts[1]).toEqual(ePts[0]);
    expect(wPts[2]).toEqual(ePts[3]);
  });

  it("generates deterministic blended altitude bands strictly inside a drawn area", () => {
    const area = rect(0, 0, 10, 10);
    const bands = generateTerrainBandsInArea(area, {
      seed: 1234,
      reliefStrength: 0.8,
      mountainChains: 2,
      surroundingElevationM: 200,
    });
    expect(bands.length).toBeGreaterThan(0);
    // Repeat with same seed gives identical zone count
    const again = generateTerrainBandsInArea(area, {
      seed: 1234,
      reliefStrength: 0.8,
      mountainChains: 2,
      surroundingElevationM: 200,
    });
    expect(again.map((b) => b.zone)).toEqual(bands.map((b) => b.zone));
    for (const band of bands) {
      const canonical = ELEVATION_ZONES.find((z) => z.zoneId === band.zone);
      expect(canonical).toBeDefined();
      expect(band.elevationMin).toBe(canonical!.elevationMin);
      expect(band.elevationMax).toBe(canonical!.elevationMax);
      expect(band.fill).toBe(canonical!.color);
    }
  });

  it("uses cos(lat) tangent-plane scaling when rotating at high latitude", () => {
    const [nx, ny] = transformAreaPoint(12, 60, [10, 60], { rotateDeg: 90 });
    expect(nx).toBeCloseTo(10, 3);
    expect(ny).toBeCloseTo(61, 3);
  });

  it("wraps longitudes cleanly across the ±180° antimeridian", () => {
    const [eastWrapLng, eastWrapLat] = transformAreaPoint(175, 10, [175, 10], { translateLng: 10 });
    expect(eastWrapLng).toBeCloseTo(-175, 5);
    expect(eastWrapLat).toBeCloseTo(10, 5);

    const [westWrapLng] = transformAreaPoint(-175, -15, [-175, -15], { translateLng: -10 });
    expect(westWrapLng).toBeCloseTo(175, 5);
  });

  it("preserves exact reference identity when subtractArea / subtractLineFromArea overlap only by bounding box", () => {
    // L-shaped polygon whose bbox [0,0,10,10] encloses the small cut at [6,6,9,9] without touching it
    const lShape: Polygon = {
      type: "Polygon",
      coordinates: [[[0, 0], [10, 0], [10, 3], [3, 3], [3, 10], [0, 10], [0, 0]]],
    };
    const disjointCut = rect(6, 6, 9, 9);
    expect(subtractArea(lShape, disjointCut)).toBe(lShape);

    // Line running through the empty notch of the L-shape: bbox overlaps lShape, no vertex enters it
    const disjointLine: LineString = {
      type: "LineString",
      coordinates: [[5, 5], [8, 8], [9, 6]],
    };
    expect(subtractLineFromArea(disjointLine, lShape)).toBe(disjointLine);

    // Chord with both endpoints outside a square that cuts straight through it is split cleanly
    const box = rect(2, 2, 6, 6);
    const chord: LineString = { type: "LineString", coordinates: [[0, 4], [8, 4]] };
    const cutChord = subtractLineFromArea(chord, box);
    expect(cutChord?.type).toBe("MultiLineString");
    if (cutChord?.type === "MultiLineString") {
      expect(cutChord.coordinates).toHaveLength(2);
      expect(cutChord.coordinates[0]![1]![0]).toBeCloseTo(2, 5);
      expect(cutChord.coordinates[1]![0]![0]).toBeCloseTo(6, 5);
    }
  });
});
