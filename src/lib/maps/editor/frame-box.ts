import type { Geometry, Position } from "geojson";
import { wrapLng } from "~/lib/maps/border-editor";
import { goesRound } from "~/lib/maps/editor/building-geom-ops";
import { unwrapRingLng } from "~/lib/maps/planet";

type Box = [west: number, south: number, east: number, north: number];

/** The positions of each part: a point, a line or a polygon's outer ring. */
function partsOf(geometry: Geometry): Position[][] {
  switch (geometry.type) {
    case "Point":
      return [[geometry.coordinates]];
    case "MultiPoint":
      return geometry.coordinates.map((point) => [point]);
    case "LineString":
      return [geometry.coordinates];
    case "MultiLineString":
      return geometry.coordinates;
    case "Polygon":
      return geometry.coordinates.slice(0, 1);
    case "MultiPolygon":
      return geometry.coordinates.flatMap((rings) => rings.slice(0, 1));
    case "GeometryCollection":
      return geometry.geometries.flatMap(partsOf);
    default:
      return [];
  }
}

/** A part's own box with its west edge on the map and its east edge past 180 where it crosses. */
function partBox(part: Position[]): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lng, lat] of unwrapRingLng(part)) {
    box[0] = Math.min(box[0], lng!);
    box[1] = Math.min(box[1], lat!);
    box[2] = Math.max(box[2], lng!);
    box[3] = Math.max(box[3], lat!);
  }
  // A band round a pole drawn as a box folds up when read as a crossing
  if (box[0] === box[2] && goesRound(part)) return [-180, box[1], 180, box[3]];
  const west = wrapLng(box[0]);
  return [west, box[1], west === box[0] ? box[2] : box[2] + west - box[0], box[3]];
}

/**
 * The box to show shapes in, null for none: the smallest round all their parts, so it leaves out the widest empty
 * stretch of the globe. For shapes across 180° its east edge is past 180, and a camera fitting it goes over the short
 * side, where their plain box runs round the whole world.
 */
export function frameBox(
  geometries: readonly (Geometry | object | null | undefined)[]
): Box | null {
  const boxes = geometries
    .flatMap((geometry) => (geometry ? partsOf(geometry as Geometry) : []))
    .filter((part) => part.length > 0)
    .map(partBox)
    .sort((a, b) => a[0] - b[0]);
  if (boxes.length === 0) return null;
  let west = 0;
  let widest = -Infinity;
  let reach = Math.max(...boxes.map((b) => b[2])) - 360;
  for (const [w, , e] of boxes) {
    if (w - reach > widest) [widest, west] = [w - reach, w];
    reach = Math.max(reach, e);
  }
  return [
    west,
    Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map(([w, , e]) => (w < west ? e + 360 : e))),
    Math.max(...boxes.map((b) => b[3])),
  ];
}
