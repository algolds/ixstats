/**
 * Pure geometry and local terrain-synthesis helpers for Batch 3 (Building the map):
 * - Vertex snapping to neighbour nations and coastlines when drawing a new nation
 * - Coastline editing (grow/cut land, add/remove islands) and nation/region clipping
 * - Group move/rotate/scale around one shared pivot (preserving shared borders exactly)
 * - Local terrain band synthesis inside a drawn polygon with perimeter elevation blending
 */
import type { Feature, MultiPolygon, Polygon, Position } from "geojson";
import { bbox as turfBBox } from "@turf/bbox";
import { centroid as turfCentroid } from "@turf/centroid";
import { difference as turfDifference } from "@turf/difference";
import { featureCollection, polygon as turfPolygon } from "@turf/helpers";
import { intersect as turfIntersect } from "@turf/intersect";
import { union as turfUnion } from "@turf/union";
import { cleanPolygonGeometry } from "~/lib/maps/map-editor-geom";

export type Polygonal = Polygon | MultiPolygon;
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

const asFeature = (geometry: Polygonal): Feature<Polygonal> => ({
  type: "Feature",
  properties: {},
  geometry,
});

function collectVertices(geom: Polygonal, out: Array<[number, number]>): void {
  const rings = geom.type === "Polygon" ? geom.coordinates : geom.coordinates.flat();
  for (const ring of rings) {
    for (const pt of ring) {
      if (pt.length >= 2) out.push([pt[0]!, pt[1]!]);
    }
  }
}

function mapCoords(geom: Polygonal, fn: (lng: number, lat: number) => [number, number]): Polygonal {
  const mapRing = (ring: Position[]): Position[] => {
    const next = ring.map((pt) => fn(pt[0]!, pt[1]!));
    if (next.length >= 2) {
      const first = next[0]!;
      next[next.length - 1] = [first[0], first[1]];
    }
    return next;
  };
  if (geom.type === "Polygon") {
    return { type: "Polygon", coordinates: geom.coordinates.map(mapRing) };
  }
  return {
    type: "MultiPolygon",
    coordinates: geom.coordinates.map((poly) => poly.map(mapRing)),
  };
}

/**
 * Snaps vertices of `drawn` to the closest vertex on any neighbour border or coastline within `toleranceDeg`.
 * Keeps closed rings valid and cleans degenerate segments.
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

  const tolSq = toleranceDeg * toleranceDeg;
  const snapped = mapCoords(drawn, (lng, lat) => {
    let bestSq = tolSq;
    let best: [number, number] | null = null;
    for (const [rx, ry] of refVertices) {
      const dx = rx - lng;
      const dy = ry - lat;
      const dSq = dx * dx + dy * dy;
      if (dSq <= bestSq) {
        bestSq = dSq;
        best = [rx, ry];
      }
    }
    return best ?? [lng, lat];
  });
  return (cleanPolygonGeometry(snapped) as Polygonal | null) ?? snapped;
}

/** Unions an array of polygonal geometries into a single mask (null if empty). */
export function unionPolygons(geoms: readonly Polygonal[]): Polygonal | null {
  let acc: Feature<Polygonal> | null = null;
  for (const g of geoms) {
    const f = asFeature(g);
    if (!acc) {
      acc = f;
      continue;
    }
    try {
      const merged = turfUnion(featureCollection([acc, f]));
      if (merged?.geometry) acc = merged as Feature<Polygonal>;
    } catch {
      // Keep accumulated geometry on degenerate input
    }
  }
  return acc ? ((cleanPolygonGeometry(acc.geometry) as Polygonal | null) ?? acc.geometry) : null;
}

export function clipPolygonToMask(target: Polygonal, landMask: Polygonal | null): Polygonal | null {
  if (!landMask) return null;
  try {
    const clipped = turfIntersect(featureCollection([asFeature(target), asFeature(landMask)]));
    if (!clipped?.geometry) return null;
    return (cleanPolygonGeometry(clipped.geometry) as Polygonal | null) ?? null;
  } catch {
    return target;
  }
}

export const bboxesOverlap = (a: Polygonal, b: Polygonal, pad = 0) => {
  const [aw, as, ae, an] = turfBBox(a);
  const [bw, bs, be, bn] = turfBBox(b);
  return aw - pad <= be && bw - pad <= ae && as - pad <= bn && bs - pad <= an;
};

/**
 * `target` minus the cut-away area: unchanged (the same object) when they don't overlap, null when nothing is left.
 * A coastline cut takes only the cut area from nations and regions, never re-clips them to the whole land mask.
 */
export function subtractArea(target: Polygonal, cut: Polygonal): Polygonal | null {
  if (!bboxesOverlap(target, cut)) return target;
  try {
    const rest = turfDifference(featureCollection([asFeature(target), asFeature(cut)]));
    if (!rest?.geometry) return null;
    return (cleanPolygonGeometry(rest.geometry) as Polygonal | null) ?? null;
  } catch {
    return target;
  }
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

  // "cut" or "remove-island": subtract editPolygon from every intersecting land feature
  for (const f of landFeatures) {
    if (!bboxesOverlap(f.geometry, editPolygon)) {
      if (includeLandMask) surviving.push(f.geometry);
      continue;
    }
    let diff: Feature<Polygonal> | null = null;
    try {
      diff = turfDifference(featureCollection([asFeature(f.geometry), editFeat])) as Feature<Polygonal> | null;
    } catch {
      diff = asFeature(f.geometry);
    }
    if (!diff?.geometry) {
      removedIds.push(f.id);
      continue;
    }
    const cleaned = cleanPolygonGeometry(diff.geometry) as Polygonal | null;
    if (!cleaned) {
      removedIds.push(f.id);
      continue;
    }
    if (JSON.stringify(cleaned) !== JSON.stringify(f.geometry)) {
      updated.push({ id: f.id, geometry: cleaned });
    }
    if (includeLandMask) surviving.push(cleaned);
  }

  return {
    updated,
    removedIds,
    added,
    landMask: includeLandMask ? unionPolygons(surviving) : null,
  };
}

/** Transforms a single `[lng, lat]` point around `pivot` using the same affine math as `transformAreaPolygons`. */
export function transformAreaPoint(
  lng: number,
  lat: number,
  pivot: [number, number],
  params: AreaTransformParams
): [number, number] {
  const [px, py] = pivot;
  const scale = params.scaleFactor ?? 1;
  const rad = ((params.rotateDeg ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = params.translateLng ?? 0;
  const dy = params.translateLat ?? 0;
  const sx = (lng - px) * scale;
  const sy = (lat - py) * scale;
  const rx = sx * cos - sy * sin;
  const ry = sx * sin + sy * cos;
  const nx = Math.round((rx + px + dx) * 1e6) / 1e6;
  const ny = Math.round((ry + py + dy) * 1e6) / 1e6;
  if (nx < -180 || nx > 180 || ny < -85 || ny > 85) {
    throw new Error("Transform would push borders outside map bounds (-180..180° lng, -85..85° lat)");
  }
  return [nx, ny];
}

/**
 * Moves, rotates, and/or scales a group of polygons (a continent or selection of nations) around ONE shared
 * pivot so every shared border vertex transforms identically and stays topologically watertight.
 */
export function transformAreaPolygons<T extends { id: string; geometry: Polygonal }>(
  items: readonly T[],
  params: AreaTransformParams
): Array<{ id: string; geometry: Polygonal }> {
  if (items.length === 0) return [];
  const pivot: [number, number] =
    params.pivot ??
    (() => {
      const fc = featureCollection(items.map((item) => asFeature(item.geometry)));
      const c = turfCentroid(fc).geometry.coordinates;
      return [c[0] ?? 0, c[1] ?? 0];
    })();

  const transformPoint = (lng: number, lat: number): [number, number] =>
    transformAreaPoint(lng, lat, pivot, params);

  return items.map((item) => ({
    id: item.id,
    geometry: mapCoords(item.geometry, transformPoint),
  }));
}

/** Deterministic PRNG (Mulberry32) for repeatable local terrain generation. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ZONE_PALETTE: ReadonlyArray<{ zone: string; min: number; max: number; fill: string }> = [
  { zone: "zone_0", min: 0, max: 150, fill: "#b8d4a8" },
  { zone: "zone_1", min: 150, max: 400, fill: "#d2e2b4" },
  { zone: "zone_2", min: 400, max: 800, fill: "#e8e3b8" },
  { zone: "zone_3", min: 800, max: 1400, fill: "#e6cfa0" },
  { zone: "zone_4", min: 1400, max: 2200, fill: "#d9b086" },
  { zone: "zone_5", min: 2200, max: 3200, fill: "#c6926c" },
  { zone: "zone_6", min: 3200, max: 4400, fill: "#b07b5d" },
  { zone: "zone_7", min: 4400, max: 5800, fill: "#d0c8c4" },
  { zone: "zone_8", min: 5800, max: 8500, fill: "#f2f4f7" },
];

function zoneForElevation(metres: number) {
  for (let i = ZONE_PALETTE.length - 1; i >= 0; i--) {
    if (metres >= ZONE_PALETTE[i]!.min) return ZONE_PALETTE[i]!;
  }
  return ZONE_PALETTE[0]!;
}

/**
 * Generates altitude band polygons strictly clipped inside `areaPolygon`, blending smoothly into
 * `options.surroundingElevationM` at the perimeter so there are no cliff edges against existing relief.
 */
export function generateTerrainBandsInArea(
  areaPolygon: Polygonal,
  options: LocalTerrainOptions & { landMask?: Polygonal | null }
): SynthesizedAltitudeBand[] {
  const effectiveArea = options.landMask
    ? clipPolygonToMask(areaPolygon, options.landMask)
    : areaPolygon;
  if (!effectiveArea) return [];
  const [minX, minY, maxX, maxY] = turfBBox(asFeature(effectiveArea));
  const width = maxX - minX;
  const height = maxY - minY;
  if (width <= 0 || height <= 0) return [];

  const rand = mulberry32(options.seed);
  const strength = Math.max(0.15, Math.min(1, options.reliefStrength));
  const chains = Math.max(1, Math.min(6, Math.round(options.mountainChains)));
  const ridges = Array.from({ length: chains }, () => ({
    x: minX + width * (0.2 + rand() * 0.6),
    y: minY + height * (0.2 + rand() * 0.6),
    rx: width * (0.12 + rand() * 0.22),
    ry: height * (0.12 + rand() * 0.22),
    peak: (1200 + rand() * 5200) * strength,
  }));

  const cols = 10;
  const rows = 10;
  const dx = width / cols;
  const dy = height / rows;
  const byZone = new Map<string, Polygonal[]>();

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = minX + c * dx;
      const y0 = minY + r * dy;
      const cx = x0 + dx / 2;
      const cy = y0 + dy / 2;
      const cell = turfPolygon([
        [
          [x0, y0],
          [x0 + dx, y0],
          [x0 + dx, y0 + dy],
          [x0, y0 + dy],
          [x0, y0],
        ],
      ]).geometry;
      const clipped = clipPolygonToMask(cell, effectiveArea);
      if (!clipped) continue;

      // Smooth radial falloff toward perimeter so generated relief blends into surrounding elevation
      const nx = (cx - minX) / width;
      const ny = (cy - minY) / height;
      const edgeDist = Math.min(nx, 1 - nx, ny, 1 - ny);
      const blend = Math.min(1, edgeDist / 0.22);
      const smoothBlend = blend * blend * (3 - 2 * blend);

      let ridgeBoost = 0;
      for (const ridge of ridges) {
        const d2 = ((cx - ridge.x) / ridge.rx) ** 2 + ((cy - ridge.y) / ridge.ry) ** 2;
        ridgeBoost = Math.max(ridgeBoost, ridge.peak * Math.exp(-d2 * 1.4));
      }
      const elev = options.surroundingElevationM + ridgeBoost * smoothBlend;
      const z = zoneForElevation(elev);
      byZone.set(z.zone, [...(byZone.get(z.zone) ?? []), clipped]);
    }
  }

  const bands: SynthesizedAltitudeBand[] = [];
  for (const meta of ZONE_PALETTE) {
    const cells = byZone.get(meta.zone);
    if (!cells || cells.length === 0) continue;
    const merged = unionPolygons(cells);
    if (!merged) continue;
    bands.push({
      featureId: `terrain_${options.seed}_${meta.zone}`,
      zone: meta.zone,
      elevationMin: meta.min,
      elevationMax: meta.max,
      fill: meta.fill,
      geometry: merged,
    });
  }
  return bands;
}
