import type { MultiPolygon, Polygon, Position } from "geojson";
import { findNearestEdge, type EdgeRef, type NeighborChanges } from "./border-editor";
import type { TraceFeature } from "./border-trace";

/** Collects visible traceable river/lake line features from loaded world map layers. */
export function collectTraceFeatures(
  layers: Array<{ type: string; data: { features: TraceFeature[] } }> | undefined,
  visibleLayers: Set<string>
): TraceFeature[] {
  if (!layers) return [];
  const features: TraceFeature[] = [];
  for (const layerType of ["rivers", "lakes"]) {
    if (!visibleLayers.has(layerType)) continue;
    const layer = layers.find((l) => l.type === layerType);
    if (!layer?.data?.features) continue;
    for (const f of layer.data.features) {
      if (
        f.geometry &&
        (f.geometry.type === "LineString" || f.geometry.type === "MultiLineString")
      ) {
        features.push(f);
      }
    }
  }
  return features;
}

function spliceRingAtEdge(
  geometry: Polygon | MultiPolygon,
  edge: EdgeRef,
  points: Position[]
): Polygon | MultiPolygon {
  if (points.length === 0) return geometry;
  if (geometry.type === "Polygon") {
    const rings = geometry.coordinates.map((r, i) =>
      i === edge.ringIndex ? [...r.slice(0, edge.startIndex + 1), ...points, ...r.slice(edge.startIndex + 1)] : r
    );
    return { type: "Polygon", coordinates: rings };
  }
  let ringOffset = 0;
  const polys = geometry.coordinates.map((poly) =>
    poly.map((r) => {
      const curIdx = ringOffset++;
      if (curIdx !== edge.ringIndex) return r;
      return [...r.slice(0, edge.startIndex + 1), ...points, ...r.slice(edge.startIndex + 1)];
    })
  );
  return { type: "MultiPolygon", coordinates: polys };
}

/** Splices a traced run of vertices into `geometry` at the edge nearest `startPoint` in O(N + K). */
export function spliceTracedVertices(
  geometry: Polygon | MultiPolygon,
  startPoint: Position,
  traced: Position[]
): Polygon | MultiPolygon | null {
  const nearestEdge = findNearestEdge(geometry, startPoint);
  if (!nearestEdge) return null;
  return spliceRingAtEdge(geometry, nearestEdge.ref, traced);
}

/**
 * Neighbour outlines with one undo entry's neighbour changes rolled back ("before") or replayed ("after").
 * A neighbour back on its loaded outline is no longer dirty.
 */
export function applyNeighborUndoChanges(
  neighborGeometries: Record<string, Polygon | MultiPolygon>,
  dirtyNeighbors: Record<string, Polygon | MultiPolygon>,
  originalNeighborGeometries: Record<string, Polygon | MultiPolygon>,
  changes: NeighborChanges | undefined,
  side: "before" | "after"
): {
  neighborGeometries: Record<string, Polygon | MultiPolygon>;
  dirtyNeighbors: Record<string, Polygon | MultiPolygon>;
} {
  const moved = Object.fromEntries(
    Object.entries(changes ?? {}).map(([fid, change]) => [fid, change[side]])
  );
  const dirty = Object.entries({ ...dirtyNeighbors, ...moved }).filter(
    ([fid, g]) => g !== originalNeighborGeometries[fid]
  );
  return {
    neighborGeometries: { ...neighborGeometries, ...moved },
    dirtyNeighbors: Object.fromEntries(dirty),
  };
}
