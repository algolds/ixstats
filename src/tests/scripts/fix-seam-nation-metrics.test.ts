/** @jest-environment node */
import type { Prisma } from "@prisma/client";
import type { MultiPolygon } from "geojson";
import { planSeamFix } from "../../../scripts/realms/fix-seam-nation-metrics";
import { geometryMetrics } from "~/server/modules/maps/map-building-shared";
import { EARTH_RADIUS_KM } from "~/lib/maps/planet";

const square = (w: number, s: number, size = 2) => [
  [
    [w, s],
    [w + size, s],
    [w + size, s + size],
    [w, s + size],
    [w, s],
  ],
];
/** A 2°×2° island stored with its ring jumping the seam (179 → -179), plus a small one west of it. */
const jumping: MultiPolygon = {
  type: "MultiPolygon",
  coordinates: [
    [
      [
        [179, 0],
        [-179, 0],
        [-179, 2],
        [179, 2],
        [179, 0],
      ],
    ],
    square(170, 0, 1),
  ],
};
/** A truly wide nation (−80° to 102°) with no jump: another method measured it a little differently. */
const wide: MultiPolygon = { type: "MultiPolygon", coordinates: [square(-80, 40), square(100, 40)] };

const row = (geometry: MultiPolygon, areaSqKm: number | null, centroid: [number, number]) => ({
  id: "ml1",
  featureId: "F",
  countryId: "c1",
  areaSqKm,
  centroid: { type: "Point", coordinates: centroid },
  // As the row comes from the database: plain JSON
  geometry: JSON.parse(JSON.stringify(geometry)) as Prisma.JsonValue,
});

describe("fix-seam-nation-metrics", () => {
  it("re-measures a nation whose ring jumps the seam, keeping the stored centroid shape", () => {
    const fix = planSeamFix(row(jumping, 30_000_000, [90, 1]), EARTH_RADIUS_KM);
    // ~49k km² for the 2°×2° island plus ~12k for the 1° one, not most of the globe
    expect(fix?.areaSqKm).toBeLessThan(70_000);
    const [lng] = (fix?.centroid as { coordinates: [number, number] }).coordinates;
    expect(Math.abs(lng)).toBeGreaterThan(170);
  });

  it("is idempotent once the layer is measured right", () => {
    const { areaSqKm, centroid } = geometryMetrics(jumping, EARTH_RADIUS_KM);
    expect(planSeamFix(row(jumping, areaSqKm, centroid), EARTH_RADIUS_KM)).toBeNull();
  });

  it("leaves a wide nation alone when its area is only a few per cent off and its centroid is in place", () => {
    const { areaSqKm, centroid } = geometryMetrics(wide, EARTH_RADIUS_KM);
    expect(centroid[0]).toBeCloseTo(11, 0);
    expect(planSeamFix(row(wide, areaSqKm * 0.99, centroid), EARTH_RADIUS_KM)).toBeNull();
  });

  it("keeps an area that is already right and only moves a mid-globe centroid", () => {
    const islands: MultiPolygon = { type: "MultiPolygon", coordinates: [square(176, 0), square(-179, 0)] };
    const { areaSqKm, centroid } = geometryMetrics(islands, EARTH_RADIUS_KM);
    const fix = planSeamFix(row(islands, areaSqKm * 1.02, [0, 1]), EARTH_RADIUS_KM);
    expect(fix?.areaChanged).toBe(false);
    expect(fix?.areaSqKm).toBeCloseTo(areaSqKm * 1.02, 6);
    expect((fix?.centroid as { coordinates: [number, number] }).coordinates).toEqual(centroid);
  });

  it("leaves the centroid of a nation round a pole alone", () => {
    // Dense along 70°S, as real outlines are (great-circle edges between far-apart points would sag poleward)
    const edge = Array.from({ length: 73 }, (_, i) => [-180 + i * 5, -70]);
    const cap: MultiPolygon = {
      type: "MultiPolygon",
      coordinates: [[[...edge, [180, -90], [-180, -90], [-180, -70]]]],
    };
    const { areaSqKm } = geometryMetrics(cap, EARTH_RADIUS_KM);
    // Its stored area agrees with the sphere (the planar figure would not), and its centroid longitude means nothing
    const spherical = 2 * Math.PI * EARTH_RADIUS_KM ** 2 * (1 - Math.sin((70 * Math.PI) / 180));
    expect(planSeamFix(row(cap, spherical, [45, -80]), EARTH_RADIUS_KM)).toBeNull();
    expect(areaSqKm).not.toBeCloseTo(spherical, -4);
  });
});
