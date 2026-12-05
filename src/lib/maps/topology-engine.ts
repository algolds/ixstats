/**
 * Topology Engine — shared-edge cascading for subdivision vertex editing.
 *
 * Pure functions — no React, no database, no side effects.
 * Builds a spatial-hash index of polygon vertices so that dragging a shared
 * boundary vertex can cascade the move to all adjacent features in O(1).
 */

import type { Position, Polygon, MultiPolygon } from "geojson";
import { getAllRings, rebuildGeometry } from "./border-editor";

type VertexKey = string & { readonly __brand: "VertexKey" };

export interface TopologyRef {
  featureId: string;
  ringIndex: number;
  vertexIndex: number;
}

/**
 * Spatial hash: quantized coordinate key → list of feature/ring/vertex refs
 * that share that coordinate.
 */
export type TopologyIndex = Map<VertexKey, TopologyRef[]>;

/**
 * Quantize a coordinate to given decimal places (~1.1 m precision at 5 decimals) for
 * spatial-hash bucketing.
 */
function toVertexKey(coord: Position, precision = 5): VertexKey {
  return `${coord[0]!.toFixed(precision)},${coord[1]!.toFixed(precision)}` as VertexKey;
}

export function vkey(coord: Position): VertexKey {
  return toVertexKey(coord, 5);
}

/** Whether the last vertex of a non-empty ring repeats the first. */
function endsMatch(ring: Position[]): boolean {
  const first = ring[0]!;
  const last = ring[ring.length - 1]!;
  return first[0] === last[0] && first[1] === last[1];
}

/**
 * Build a spatial-hash topology index from a set of polygon features.
 * Every vertex in every ring of every feature is hashed; shared vertices
 * (same quantized coordinate) appear in the same bucket with refs to each
 * owning feature.
 *
 * The closing vertex of each ring (which duplicates the first vertex) is
 * skipped — ring closure is handled by `cascadeMoveVertex`.
 */
export function buildTopologyIndex(
  features: Array<{ id: string; geometry: Polygon | MultiPolygon }>
): TopologyIndex {
  const index: TopologyIndex = new Map();

  for (const feat of features) {
    const rings = getAllRings(feat.geometry);
    for (let ri = 0; ri < rings.length; ri++) {
      const ring = rings[ri]!;
      // Skip the closing vertex (same as ring[0])
      const len = ring.length > 0 && endsMatch(ring) ? ring.length - 1 : ring.length;
      for (let vi = 0; vi < len; vi++) {
        const key = vkey(ring[vi]!);
        let bucket = index.get(key);
        if (!bucket) {
          bucket = [];
          index.set(key, bucket);
        }
        bucket.push({ featureId: feat.id, ringIndex: ri, vertexIndex: vi });
      }
    }
  }

  return index;
}

/**
 * Moves an explicit list of `TopologyRef`s to `newCoord` without mutating any topology index.
 * Used during vertex drags where partner refs are captured once on pointer-down so dragging
 * across unrelated vertices never welds them together.
 */
export function cascadeMoveRefs(
  geometries: Map<string, Polygon | MultiPolygon>,
  refs: readonly TopologyRef[],
  newCoord: Position
): Map<string, Polygon | MultiPolygon> {
  const updated = new Map<string, Polygon | MultiPolygon>();
  if (refs.length === 0) return updated;

  const moved = (): Position => [newCoord[0]!, newCoord[1]!];
  const edited = new Map<string, { rings: Position[][]; copied: Set<number> }>();

  for (const ref of refs) {
    const original = geometries.get(ref.featureId);
    if (!original) continue;
    const originalRings = getAllRings(original);
    const originalRing = originalRings[ref.ringIndex];
    if (!originalRing || ref.vertexIndex >= originalRing.length) continue;

    let entry = edited.get(ref.featureId);
    if (!entry) {
      entry = { rings: [...originalRings], copied: new Set() };
      edited.set(ref.featureId, entry);
    }
    if (!entry.copied.has(ref.ringIndex)) {
      entry.rings[ref.ringIndex] = [...originalRing];
      entry.copied.add(ref.ringIndex);
    }
    const ring = entry.rings[ref.ringIndex]!;
    ring[ref.vertexIndex] = moved();

    if (originalRing.length > 1 && endsMatch(originalRing)) {
      if (ref.vertexIndex === 0) ring[ring.length - 1] = moved();
      if (ref.vertexIndex === ring.length - 1) ring[0] = moved();
    }
  }
  for (const [featureId, { rings }] of edited) {
    updated.set(featureId, rebuildGeometry(geometries.get(featureId)!, rings));
  }
  return updated;
}

/**
 * Given a topology index, move every vertex that shares the `oldKey`
 * coordinate to `newCoord`. Returns a map of featureId → updated geometry
 * for every feature that was modified (including the primary feature).
 *
 * **Mutates the index** to keep it in sync (moves refs from oldKey to newKey).
 */
export function cascadeMoveVertex(
  index: TopologyIndex,
  geometries: Map<string, Polygon | MultiPolygon>,
  oldKey: VertexKey | string,
  newCoord: Position
): Map<string, Polygon | MultiPolygon> {
  const vKey = oldKey as VertexKey;
  const refs = index.get(vKey);
  if (!refs || refs.length === 0) return new Map();

  const updated = cascadeMoveRefs(geometries, refs, newCoord);

  // Migrate refs from the old key to the new one
  const newKey = vkey(newCoord);
  if (vKey !== newKey) {
    index.delete(vKey);
    index.set(newKey, [...(index.get(newKey) || []), ...refs]);
  }

  return updated;
}
