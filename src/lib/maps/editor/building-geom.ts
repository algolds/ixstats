/**
 * Pure geometry and local terrain-synthesis helpers for Batch 3 (Building the map):
 * - Vertex snapping to neighbour nations and coastlines when drawing a new nation
 * - Coastline editing (grow/cut land, add/remove islands) and nation/region clipping
 * - Group move/rotate/scale around one shared pivot (preserving shared borders exactly)
 * - Local terrain band synthesis inside a drawn polygon with perimeter elevation blending
 */
import type { Feature, Position } from "geojson";
import { centroid as turfCentroid } from "@turf/centroid";
import { featureCollection } from "@turf/helpers";
import { intersect as turfIntersect } from "@turf/intersect";
import { union as turfUnion } from "@turf/union";
import { ELEVATION_ZONES } from "~/lib/maps/elevation-config";
import { cleanPolygonGeometry } from "~/lib/maps/map-editor-geom";
import { generateContinentPatch } from "~/lib/worldgen/continent-patch";
import { unwrapNear } from "~/lib/maps/planet";
import {
  asFeature,
  bboxesOverlap,
  cachedBBox,
  clipLineToMask,
  clipPolygonToMask,
  polygonsOverlapArea,
  splitAtSeam,
  splitLineByPolygon,
  subtractArea,
  subtractLineFromArea,
  unionPolygons,
  type LinearGeom,
  type Polygonal,
} from "./building-geom-ops";

export {
  bboxesOverlap,
  cachedBBox,
  clipLineToMask,
  clipPolygonToMask,
  polygonsOverlapArea,
  splitAtSeam,
  splitLineByPolygon,
  subtractArea,
  subtractLineFromArea,
  unionPolygons,
  type LinearGeom,
  type Polygonal,
};
export type CoastlineOperation = "grow" | "cut" | "add-island" | "remove-island";

export interface AreaTransformParams {
  translateLng?: number;
  translateLat?: number;
  rotateDeg?: number;
  scaleFactor?: number;
  pivot?: [number, number];
}

export interface LocalTerrainOptions {
  seed: number;
  /** 0.2 (gentle hills) to 1.0 (alpine ranges) */
  reliefStrength: number;
  /** 1 to 6 mountain ridges inside the drawn area */
  mountainChains: number;
  /** Target elevation (metres) at the perimeter to blend smoothly into surrounding relief */
  surroundingElevationM: number;
}

export interface SynthesizedAltitudeBand {
  featureId: string;
  zone: string;
  elevationMin: number;
  elevationMax: number;
  fill: string;
  geometry: Polygonal;
}

function collectVertices(geom: Polygonal, out: Array<[number, number]>): void {
  const rings = geom.type === "Polygon" ? geom.coordinates : geom.coordinates.flat();
  for (const ring of rings) {
    for (const pt of ring) {
      if (pt.length >= 2) out.push([pt[0]!, pt[1]!]);
    }
  }
}

function mapRings(geom: Polygonal, mapRing: (ring: Position[]) => Position[]): Polygonal {
  if (geom.type === "Polygon") {
    return { type: "Polygon", coordinates: geom.coordinates.map(mapRing) };
  }
  return {
    type: "MultiPolygon",
    coordinates: geom.coordinates.map((poly) => poly.map(mapRing)),
  };
}

function mapCoords(geom: Polygonal, fn: (lng: number, lat: number) => [number, number]): Polygonal {
  return mapRings(geom, (ring) => {
    const next = ring.map((pt) => fn(pt[0]!, pt[1]!));
    if (next.length >= 2) {
      const first = next[0]!;
      next[next.length - 1] = [first[0], first[1]];
    }
    return next;
  });
}

const VERTEX_KEY_OFFSET = 16_384;

function vertexCellKey(gx: number, gy: number): number {
  return (gx + VERTEX_KEY_OFFSET) * (2 * VERTEX_KEY_OFFSET) + gy + VERTEX_KEY_OFFSET;
}

/**
 * Snaps vertices of `drawn` to the closest vertex on any neighbour border or coastline within `toleranceDeg`.
 * Uses a spatial hash over reference vertices to avoid O(V_drawn × V_ref) scans on detailed coastlines.
 */
export function snapPolygonToNeighborsAndCoast(
  drawn: Polygonal,
  references: readonly Polygonal[],
  toleranceDeg = 0.25
): Polygonal {
  if (references.length === 0 || toleranceDeg <= 0) {
    return (cleanPolygonGeometry(drawn) as Polygonal | null) ?? drawn;
  }
  const refVertices: Array<[number, number]> = [];
  for (const r of references) {
    if (bboxesOverlap(drawn, r, toleranceDeg)) collectVertices(r, refVertices);
  }
  if (refVertices.length === 0) return drawn;

  const cellSize = Math.max(toleranceDeg, 0.05);
  const grid = new Map<number, number[]>();
  for (let i = 0; i < refVertices.length; i++) {
    const [rx, ry] = refVertices[i]!;
    const key = vertexCellKey(Math.floor(rx / cellSize), Math.floor(ry / cellSize));
    const bucket = grid.get(key);
    if (bucket) bucket.push(i);
    else grid.set(key, [i]);
  }

  const tolSq = toleranceDeg * toleranceDeg;
  const snapped = mapCoords(drawn, (lng, lat) => {
    const cosLat = Math.max(0.15, Math.cos((lat * Math.PI) / 180));
    // dx * cosLat <= toleranceDeg => |rx - lng| <= toleranceDeg / cosLat
    const lngSpan = toleranceDeg / cosLat;
    const x0 = Math.floor((lng - lngSpan) / cellSize);
    const x1 = Math.floor((lng + lngSpan) / cellSize);
    const y0 = Math.floor((lat - toleranceDeg) / cellSize);
    const y1 = Math.floor((lat + toleranceDeg) / cellSize);
    let bestSq = tolSq;
    let bestIdx = -1;
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        const bucket = grid.get(vertexCellKey(gx, gy));
        if (!bucket) continue;
        for (const idx of bucket) {
          const [rx, ry] = refVertices[idx]!;
          const dx = (rx - lng) * cosLat;
          const dy = ry - lat;
          const dSq = dx * dx + dy * dy;
          if (dSq < bestSq || (dSq === bestSq && (bestIdx === -1 || idx > bestIdx))) {
            bestSq = dSq;
            bestIdx = idx;
          }
        }
      }
    }
    return bestIdx >= 0 ? refVertices[bestIdx]! : [lng, lat];
  });
  return (cleanPolygonGeometry(snapped) as Polygonal | null) ?? snapped;
}

/** Applies `transformAreaPoint` to every coordinate of a LineString or MultiLineString. */
export function transformLineGeometry(
  line: LinearGeom,
  pivot: [number, number],
  params: AreaTransformParams
): LinearGeom {
  const transform = areaPointTransform(pivot, params);
  const mapLine = (coords: Position[]): Position[] =>
    coords.map((pt) => storedPoint(transform(pt[0]!, pt[1]!)));
  if (line.type === "LineString") {
    return { type: "LineString", coordinates: mapLine(line.coordinates) };
  }
  return { type: "MultiLineString", coordinates: line.coordinates.map(mapLine) };
}

export interface CoastlineFeature {
  id: string;
  geometry: Polygonal;
}

export interface CoastlineEditResult {
  updated: Array<{ id: string; geometry: Polygonal }>;
  removedIds: string[];
  added: Polygonal[];
  landMask: Polygonal | null;
}

/**
 * Applies a coastline edit (`grow`, `cut`, `add-island`, `remove-island`) to existing land features
 * and computes the resulting land mask used to clip nations and regions.
 */
export function applyCoastlineEdit(
  landFeatures: readonly CoastlineFeature[],
  editPolygon: Polygonal,
  operation: CoastlineOperation,
  options?: { includeLandMask?: boolean }
): CoastlineEditResult {
  const includeLandMask = options?.includeLandMask ?? true;
  const editFeat = asFeature(editPolygon);
  const updated: Array<{ id: string; geometry: Polygonal }> = [];
  const removedIds: string[] = [];
  const added: Polygonal[] = [];
  const surviving: Polygonal[] = [];

  if (operation === "add-island") {
    const clean = (cleanPolygonGeometry(editPolygon) as Polygonal | null) ?? editPolygon;
    added.push(clean);
    if (includeLandMask) {
      for (const f of landFeatures) surviving.push(f.geometry);
      surviving.push(clean);
    }
    return {
      updated,
      removedIds,
      added,
      landMask: includeLandMask ? unionPolygons(surviving) : null,
    };
  }

  if (operation === "grow") {
    const cleanEdit = (cleanPolygonGeometry(editPolygon) as Polygonal | null) ?? editPolygon;
    if (landFeatures.length === 0) {
      added.push(cleanEdit);
      return { updated, removedIds, added, landMask: includeLandMask ? cleanEdit : null };
    }
    // Union ALL existing land features that intersect the drawn growth polygon so multi-continent
    // realms grow the right continent (and bridge islands cleanly).
    const intersecting: CoastlineFeature[] = [];
    const untouched: CoastlineFeature[] = [];
    for (const f of landFeatures) {
      let hits = false;
      if (bboxesOverlap(f.geometry, editPolygon)) {
        try {
          hits = turfIntersect(featureCollection([asFeature(f.geometry), editFeat])) !== null;
        } catch {
          hits = false;
        }
      }
      if (hits) intersecting.push(f);
      else untouched.push(f);
    }

    if (intersecting.length === 0) {
      // Drawn outside all existing landmasses: create a new landmass/island
      added.push(cleanEdit);
      if (includeLandMask) {
        for (const f of landFeatures) surviving.push(f.geometry);
        surviving.push(cleanEdit);
      }
      return {
        updated,
        removedIds,
        added,
        landMask: includeLandMask ? unionPolygons(surviving) : null,
      };
    }

    const primary = intersecting[0]!;
    let mergedAcc: Feature<Polygonal> = asFeature(cleanEdit);
    for (const f of intersecting) {
      const merged = turfUnion(featureCollection([mergedAcc, asFeature(f.geometry)]));
      if (!merged?.geometry) {
        throw new Error("Could not merge coastline growth with existing landmass");
      }
      mergedAcc = merged as Feature<Polygonal>;
    }
    const nextGeom =
      (cleanPolygonGeometry(mergedAcc.geometry) as Polygonal | null) ?? mergedAcc.geometry;
    updated.push({ id: primary.id, geometry: nextGeom });
    for (const extra of intersecting.slice(1)) removedIds.push(extra.id);
    if (includeLandMask) {
      surviving.push(nextGeom);
      for (const f of untouched) surviving.push(f.geometry);
    }
    return {
      updated,
      removedIds,
      added,
      landMask: includeLandMask ? unionPolygons(surviving) : null,
    };
  }

  // "cut" or "remove-island": subtract editPolygon from every land feature it overlaps
  for (const f of landFeatures) {
    const rest = subtractArea(f.geometry, editPolygon);
    if (!rest) {
      removedIds.push(f.id);
      continue;
    }
    if (rest !== f.geometry) updated.push({ id: f.id, geometry: rest });
    if (includeLandMask) surviving.push(rest);
  }

  return {
    updated,
    removedIds,
    added,
    landMask: includeLandMask ? unionPolygons(surviving) : null,
  };
}

function wrapLongitude(lng: number): number {
  let wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  if (wrapped === -180 && lng > 0) wrapped = 180;
  return Math.round(wrapped * 1e6) / 1e6;
}

/** Longitude range, circular mean longitude and mean latitude of the shapes' outer rings. */
function longitudeStats(items: readonly { geometry: Polygonal }[]) {
  let minLng = Infinity;
  let maxLng = -Infinity;
  let sumSin = 0;
  let sumCos = 0;
  let sumLat = 0;
  let count = 0;
  for (const { geometry } of items) {
    const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
    for (const [outer = []] of polygons) {
      const first = outer[0];
      const last = outer[outer.length - 1];
      const closed = outer.length > 1 && first![0] === last![0] && first![1] === last![1];
      for (let i = 0; i < outer.length - (closed ? 1 : 0); i++) {
        const [lng, lat] = outer[i] as [number, number];
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        const rad = (lng * Math.PI) / 180;
        sumSin += Math.sin(rad);
        sumCos += Math.cos(rad);
        sumLat += lat;
        count++;
      }
    }
  }
  return {
    span: count > 0 ? maxLng - minLng : 0,
    circularLng: (Math.atan2(sumSin, sumCos) * 180) / Math.PI,
    meanLat: count > 0 ? sumLat / count : 0,
  };
}

/**
 * The shared pivot of a group of shapes, for the preview and the server alike: their centroid, or, when they span
 * more than 180° (a nation across ±180°), the circular mean longitude, which does not land mid-globe. Null for none.
 */
export function computeSelectionPivot(
  items: readonly { geometry: Polygonal }[]
): [number, number] | null {
  if (items.length === 0) return null;
  const stats = longitudeStats(items);
  if (stats.span > 180) return [stats.circularLng, stats.meanLat];
  const shapes = items.map(({ geometry }): Feature<Polygonal> => ({
    type: "Feature",
    properties: {},
    geometry,
  }));
  const c = turfCentroid(featureCollection(shapes)).geometry.coordinates;
  return [c[0] ?? 0, c[1] ?? 0];
}

/**
 * The move/rotate/scale of one point around `pivot`, shared by the preview and the server: cos(lat)-scaled
 * tangent-plane math on the point's nearest world copy to the pivot. Longitudes come back unwrapped, latitudes
 * unchecked.
 */
export function areaPointTransform(
  [px, py]: readonly [number, number],
  params: AreaTransformParams
): (lng: number, lat: number) => [number, number] {
  const scale = params.scaleFactor ?? 1;
  const rad = ((params.rotateDeg ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = params.translateLng ?? 0;
  const dy = params.translateLat ?? 0;
  // Scale longitude by cos(pivotLat) during rotation so rotated shapes keep true geodesic aspect ratio.
  const cosLat = Math.max(0.15, Math.cos((py * Math.PI) / 180));
  return (lng, lat) => {
    const sx = (unwrapNear(lng, px) - px) * cosLat * scale;
    const sy = (lat - py) * scale;
    return [(sx * cos - sy * sin) / cosLat + px + dx, sx * sin + sy * cos + py + dy];
  };
}

/** Wraps a transformed point into ±180° and rounds it; throws past the map's latitudes. */
function storedPoint([lng, lat]: [number, number]): [number, number] {
  const ny = Math.round(lat * 1e6) / 1e6;
  if (ny < -85 || ny > 85) {
    throw new Error("Transform would push borders outside map latitude bounds (-85..85° lat)");
  }
  return [wrapLongitude(lng), ny];
}

/** Transforms a single `[lng, lat]` point around `pivot` (see areaPointTransform), wrapped into ±180° for storing. */
export function transformAreaPoint(
  lng: number,
  lat: number,
  pivot: [number, number],
  params: AreaTransformParams
): [number, number] {
  return storedPoint(areaPointTransform(pivot, params)(lng, lat));
}

/**
 * The ring with each vertex on the antimeridian written on the side of the vertex after it: 180 and -180 are one
 * place, and a shape that only touches the seam must not be stored as one that crosses it.
 */
function settleSeamVertices(ring: Position[]): Position[] {
  if (!ring.some(([lng]) => Math.abs(lng!) === 180)) return ring;
  const out = [...ring];
  let side = 0;
  // Twice round, so a run of seam vertices at the end takes its side from the start
  for (let i = 2 * out.length - 1; i >= 0; i--) {
    const [lng, lat] = out[i % out.length] as [number, number];
    if (Math.abs(lng) !== 180) side = Math.sign(lng);
    else if (side !== 0) out[i % out.length] = [180 * side, lat];
  }
  return out;
}

/**
 * Moves, rotates, and/or scales a group of polygons (a continent or selection of nations) around ONE shared
 * pivot so every shared border vertex transforms identically and stays topologically watertight.
 */
export function transformAreaPolygons<T extends { id: string; geometry: Polygonal }>(
  items: readonly T[],
  params: AreaTransformParams
): Array<{ id: string; geometry: Polygonal }> {
  const pivot = params.pivot ?? computeSelectionPivot(items);
  if (!pivot) return [];
  const transform = areaPointTransform(pivot, params);
  return items.map((item) => ({
    id: item.id,
    geometry: mapRings(
      mapCoords(item.geometry, (lng, lat) => storedPoint(transform(lng, lat))),
      settleSeamVertices
    ),
  }));
}

/**
 * Generates canonical UPG v2 altitude band polygons strictly clipped inside `areaPolygon`,
 * replacing the legacy 10x10 rectangle grid while preserving the `SynthesizedAltitudeBand[]` contract.
 */
export function generateTerrainBandsInArea(
  areaPolygon: Polygonal,
  options: LocalTerrainOptions & { landMask?: Polygonal | null }
): SynthesizedAltitudeBand[] {
  const patch = generateContinentPatch({
    areaPolygon,
    mode: "terrain-only",
    existingLandPolygon: options.landMask ?? null,
    params: {
      seed: options.seed,
      reliefStrength: options.reliefStrength,
      mountainChains: options.mountainChains,
      surroundingElevationM: options.surroundingElevationM,
      includeClimate: false,
      includeRivers: false,
      includeLakes: false,
      includeNations: false,
    },
  });

  const bands: SynthesizedAltitudeBand[] = [];
  for (const feat of patch.layers.altitudes.features) {
    if (feat.geometry?.type !== "Polygon" && feat.geometry?.type !== "MultiPolygon") continue;
    const zoneId =
      typeof feat.properties?.zoneId === "string"
        ? feat.properties.zoneId
        : typeof feat.properties?.zone === "string"
          ? feat.properties.zone
          : "zone_0";
    const meta = ELEVATION_ZONES.find((z) => z.zoneId === zoneId) ?? ELEVATION_ZONES[0]!;
    bands.push({
      featureId: `terrain_${options.seed}_${meta.zoneId}`,
      zone: meta.zoneId,
      elevationMin: meta.elevationMin,
      elevationMax: meta.elevationMax,
      fill: meta.color,
      geometry: feat.geometry,
    });
  }
  return bands;
}
