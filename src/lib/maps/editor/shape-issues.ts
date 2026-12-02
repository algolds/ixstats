/**
 * What is wrong with a shape draft before it is saved: overlaps with neighbours, a border that crosses itself, and
 * slivers (tiny detached pieces). Pure; the draft bar lists them and Save still works.
 */
import { area } from "@turf/area";
import { bbox } from "@turf/bbox";
import { featureCollection, feature as toFeature } from "@turf/helpers";
import { intersect } from "@turf/intersect";
import { kinks } from "@turf/kinks";
import type { MultiPolygon, Polygon } from "geojson";

type Area = Polygon | MultiPolygon;
type Box = [number, number, number, number];

export interface ShapeIssue {
  kind: "overlap" | "sliver" | "self-intersection";
  /** The neighbour an overlap is with */
  with?: string;
  /** Where to zoom to see it */
  bbox: Box;
}

/** Overlaps and pieces smaller than this (km²) are drawing noise. */
const OVERLAP_KM2 = 1;
const SLIVER_KM2 = 5;

const km2 = (g: Area | null | undefined) => (g ? area(toFeature(g)) / 1_000_000 : 0);
const boxOf = (g: Area) => bbox(toFeature(g)) as Box;

export function shapeIssues(
  draft: Area,
  neighbours: readonly { featureId: string; name: string; geometry: Area }[]
): ShapeIssue[] {
  const issues: ShapeIssue[] = [];
  const parts: Polygon[] =
    draft.type === "Polygon" ? [draft] : draft.coordinates.map((coordinates) => ({ type: "Polygon", coordinates }));
  if (parts.some((p) => kinks(toFeature(p)).features.length > 0)) {
    issues.push({ kind: "self-intersection", bbox: boxOf(draft) });
    return issues; // overlap maths on a crossed border is unreliable
  }
  for (const n of neighbours) {
    const shared = intersect(featureCollection([toFeature(draft), toFeature(n.geometry)]))?.geometry;
    if (shared && km2(shared) > OVERLAP_KM2) issues.push({ kind: "overlap", with: n.name, bbox: boxOf(shared) });
  }
  if (parts.length > 1) {
    for (const p of parts) if (km2(p) < SLIVER_KM2) issues.push({ kind: "sliver", bbox: boxOf(p) });
  }
  return issues;
}
