import type { LineString, MultiPolygon, Polygon } from "geojson";
import { ELEVATION_ZONES } from "~/lib/maps/elevation-config";
import { polygonalAreaSqKm } from "~/lib/maps/planet";
import { transformGhostItems } from "~/lib/maps/editor/drawing/transform";
import {
  applyCoastlineEdit,
  clipPolygonToMask,
  polygonsOverlapArea,
  splitLineByPolygon,
  unionPolygons,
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

describe("shapes stored across ±180°", () => {
  /** 170°E to 170°W in one ring: the edges jump the seam. */
  const seam = (south = 0, north = 10): Polygon => ({
    type: "Polygon",
    coordinates: [[[170, south], [-170, south], [-170, north], [170, north], [170, south]]],
  });
  const area = (g: Polygon | MultiPolygon | null) => polygonalAreaSqKm(g);
  const wrapped = (lng: number) => ((((lng + 180) % 360) + 360) % 360) - 180;

  it("rotates and scales about the seam, as the preview does", () => {
    const values = { translateLng: 0, translateLat: 0, rotateDeg: 30, scaleFactor: 0.5 };
    const [server] = transformAreaPolygons([{ id: "n", geometry: seam() }], values);
    const ghost = transformGhostItems(
      [{ featureId: "n", displayName: "N", geometry: seam() }],
      values
    )!;
    const ghostRing = (ghost.items[0]!.geometry as Polygon).coordinates[0]!;
    const serverRing = (server!.geometry as Polygon).coordinates[0]!;
    serverRing.forEach((p, i) => {
      expect(p[0]).toBeCloseTo(wrapped(ghostRing[i]![0]!), 5);
      expect(p[1]).toBeCloseTo(ghostRing[i]![1]!, 5);
      expect(Math.abs(p[0]!)).toBeGreaterThan(170);
    });
    // The exact quarter of the area only holds near the equator, where the turn does not change the km per degree
    expect(area(server!.geometry) / area(seam())).toBeCloseTo(0.25, 1);
  });

  it("keeps the two parts of a shape split at the seam on their own sides", () => {
    const split: MultiPolygon = {
      type: "MultiPolygon",
      coordinates: [rect(170, 0, 180, 10).coordinates, rect(-180, 0, -175, 10).coordinates],
    };
    const [moved] = transformAreaPolygons([{ id: "n", geometry: split }], { translateLat: 5 });
    const [east, west] = (moved!.geometry as MultiPolygon).coordinates;
    expect(east![0]!.every(([lng]) => lng! > 0)).toBe(true);
    expect(west![0]!.every(([lng]) => lng! < 0)).toBe(true);
  });

  it("is untouched by a cut, and not overlapped by a shape, on the other side of the world", () => {
    const far = rect(35, 2, 45, 8);
    expect(polygonsOverlapArea(seam(), far)).toBe(false);
    expect(clipPolygonToMask(far, seam())).toBeNull();
    const nation = seam();
    expect(subtractArea(nation, far)).toBe(nation);
    const river: LineString = { type: "LineString", coordinates: [[36, 5], [44, 5]] };
    expect(splitLineByPolygon(river, seam())).toEqual({ inside: null, outside: river });
    const seamRiver: LineString = { type: "LineString", coordinates: [[175, 5], [-175, 5]] };
    expect(subtractLineFromArea(seamRiver, far)).toBe(seamRiver);
    const edit = applyCoastlineEdit([{ id: "land", geometry: nation }], far, "cut");
    expect(edit).toMatchObject({ updated: [], removedIds: [] });
    expect(applyCoastlineEdit([{ id: "land", geometry: nation }], far, "grow").added).toHaveLength(1);
  });

  it("is cut, clipped and merged where it is, and stays within ±180°", () => {
    // 178°E to 178°W is a fifth of the shape; the strip 172-174 lies outside a box drawn round the raw ring
    const cut: MultiPolygon = {
      type: "MultiPolygon",
      coordinates: [rect(178, -1, 180, 11).coordinates, rect(-180, -1, -178, 11).coordinates],
    };
    const rest = subtractArea(seam(), cut);
    expect(area(rest) / area(seam())).toBeCloseTo(0.8, 3);
    expect(area(clipPolygonToMask(seam(), cut)) / area(seam())).toBeCloseTo(0.2, 3);
    expect(area(clipPolygonToMask(rect(172, 2, 174, 4), seam()))).toBeCloseTo(area(rect(172, 2, 174, 4)), 0);
    const merged = unionPolygons([seam(0, 10), seam(10, 20)]);
    // Within the area helper's mean-latitude approximation
    expect(area(merged) / (area(seam(0, 10)) + area(seam(10, 20)))).toBeCloseTo(1, 1);
    for (const g of [rest, merged] as MultiPolygon[]) {
      expect(g.coordinates.flat(2).every(([lng]) => Math.abs(lng!) <= 180)).toBe(true);
      expect(g.coordinates.flat().every((r) => r.every((p, i) => i === 0 || Math.abs(p[0]! - r[i - 1]![0]!) <= 180))).toBe(true);
    }
  });

  it("leaves a band drawn round the whole world as it is", () => {
    const world = rect(-180, -20, 180, 20);
    expect(polygonsOverlapArea(world, rect(35, 2, 45, 8))).toBe(true);
    expect(area(subtractArea(world, rect(0, -20, 180, 20)))).toBeCloseTo(area(rect(-180, -20, 0, 20)), -2);
  });
});
