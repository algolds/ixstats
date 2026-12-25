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
import { frameBox } from "./frame-box";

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
const frameOf = (g: Area) => frameBox([g]) ?? boxOf(g);
const boxesTouch = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

export function shapeIssues(
  draft: Area,
  neighbours: readonly { featureId: string; name: string; geometry: Area }[]
): ShapeIssue[] {
  const issues: ShapeIssue[] = [];
  const draftBox = boxOf(draft);
  const parts: Polygon[] =
    draft.type === "Polygon"
      ? [draft]
      : draft.coordinates.map((coordinates) => ({ type: "Polygon", coordinates }));
  const hasKinks = parts.some((p) => {
    try {
      return kinks(toFeature(p)).features.length > 0;
    } catch {
      return true;
    }
  });
  if (hasKinks) {
    issues.push({ kind: "self-intersection", bbox: frameOf(draft) });
    return issues; // overlap maths on a crossed border is unreliable
  }
  const draftFeat = toFeature(draft);
  for (const n of neighbours) {
    try {
      if (!boxesTouch(draftBox, boxOf(n.geometry))) continue;
      const shared = intersect(featureCollection([draftFeat, toFeature(n.geometry)]))?.geometry;
      if (shared && km2(shared) > OVERLAP_KM2) {
        issues.push({ kind: "overlap", with: n.name, bbox: frameOf(shared) });
      }
    } catch {
      // Skip degenerate neighbour geometry rather than aborting draft validation.
    }
  }
  if (parts.length > 1) {
    for (const p of parts)
      if (km2(p) < SLIVER_KM2) issues.push({ kind: "sliver", bbox: frameOf(p) });
  }
  return issues;
}
