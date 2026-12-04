/**
 * Region-scoped Continent & Terrain Patch synthesizer (Plan 474).
 *
 * Pure module (runs in both the browser Web Worker for live preview and on the server for authoritative apply).
 * Uses UPG v2 (`generateWorldStaged`) constrained to a drawn ocean/land area so admins can expand active realms
 * with new fractal continents (or regenerate canonical 9-zone terrain) while preserving existing continents & nations.
 */
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from "geojson";
import { bbox as turfBBox } from "@turf/bbox";
import { ELEVATION_ZONES } from "~/lib/maps/elevation-config";
import {
  clipLineToMask,
  clipPolygonToMask,
  subtractArea,
  unionPolygons,
  type LinearGeom,
  type Polygonal,
} from "~/lib/maps/editor/building-geom-ops";
import { rasterizeLandMask, type LandMask } from "./land-mask";
import { generateWorld, type MeshCache } from "./v2";
import type { WorldGenParams, WorldSlot } from "./v2/types";

export type ContinentPatchMode = "new-continent" | "terrain-only";

export interface ContinentPatchParams {
  seed: number;
  /** 0.15 (rolling hills) to 1.0 (alpine ranges) */
  reliefStrength?: number;
  /** 1 to 6 mountain chains / tectonic roughness bias */
  mountainChains?: number;
  /** Target elevation (metres) at perimeter for local terrain blending */
  surroundingElevationM?: number;
  /** 0 to 0.5 offshore island density for new continents */
  islandShare?: number;
  /** 0.2 to 1.0 coastline ruggedness */
  coastlineComplexity?: number;
  /** Include Trewartha climate zones (default true for new-continent, false for terrain-only) */
  includeClimate?: boolean;
  /** Include rivers (default true for new-continent, false for terrain-only) */
  includeRivers?: boolean;
  /** Include lakes (default true for new-continent, false for terrain-only) */
  includeLakes?: boolean;
  /** Generate unclaimed nation slots inside the new continent (default false) */
  includeNations?: boolean;
  /** Target number of nation slots when includeNations is true (1..24) */
  nationCount?: number;
  /** Optional cell density override (defaults to 6000 for fast interactive preview) */
  cellCount?: number;
}

export interface ContinentPatchInput {
  areaPolygon: Polygonal;
  sketchedCoastline?: Polygonal | null;
  mode: ContinentPatchMode;
  params: ContinentPatchParams;
  /** Existing land mask (for terrain-only mode so terrain stays inside existing land) */
  existingLandPolygon?: Polygonal | null;
  /** Polygons to exclude (e.g. existing continents or claimed nations) */
  excludePolygons?: readonly Polygonal[];
}

export interface ContinentPatchLayers {
  background: FeatureCollection;
  altitudes: FeatureCollection;
  climate: FeatureCollection;
  rivers: FeatureCollection;
  lakes: FeatureCollection;
  political: FeatureCollection;
}

export interface ContinentPatchResult {
  mode: ContinentPatchMode;
  seed: number;
  layers: ContinentPatchLayers;
  slots: WorldSlot[];
  generationMs: number;
  stats: {
    landFeatures: number;
    altitudeBands: number;
    climateZones: number;
    rivers: number;
    lakes: number;
    nations: number;
  };
}

const EMPTY_FC: FeatureCollection = { type: "FeatureCollection", features: [] };

function hash2d(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothNoise2d(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2d(ix, iy, seed);
  const b = hash2d(ix + 1, iy, seed);
  const c = hash2d(ix, iy + 1, seed);
  const d = hash2d(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2d(x: number, y: number, seed: number, octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * smoothNoise2d(x * freq, y * freq, seed + i * 1013);
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return value / norm;
}

const ZONE_BY_ID = new Map(ELEVATION_ZONES.map((z) => [z.zoneId, z]));

/**
 * Sculpts an organic fractal continent (plus optional offshore islands) inside `areaPolygon`
 * onto an equirectangular `LandMask` using scanline rasterization (avoiding O(W*H) point-in-polygon checks).
 */
function buildFractalLandMask(
  areaPolygon: Polygonal,
  seed: number,
  islandShare: number,
  coastlineComplexity: number,
  width = 512
): LandMask {
  const areaMask = rasterizeLandMask(
    {
      background: {
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: {}, geometry: areaPolygon }],
      },
    },
    width
  );
  const { height } = areaMask;
  const land = new Uint8Array(width * height);
  const [minLng, minLat, maxLng, maxLat] = turfBBox({ type: "Feature", properties: {}, geometry: areaPolygon });
  const spanLng = Math.max(0.5, maxLng - minLng);
  const spanLat = Math.max(0.5, maxLat - minLat);
  const midLng = (minLng + maxLng) / 2;
  const midLat = (minLat + maxLat) / 2;

  const xStart = Math.max(0, Math.floor(((minLng + 180) / 360) * width));
  const xEnd = Math.min(width - 1, Math.ceil(((maxLng + 180) / 360) * width));
  const yStart = Math.max(0, Math.floor(((90 - maxLat) / 180) * height));
  const yEnd = Math.min(height - 1, Math.ceil(((90 - minLat) / 180) * height));

  const freq = 2.4 + coastlineComplexity * 3.0;
  const islandThreshold = 0.74 - Math.min(0.4, islandShare) * 0.45;
  let landPixels = 0;

  for (let y = yStart; y <= yEnd; y++) {
    const lat = 90 - ((y + 0.5) / height) * 180;
    const ny = (lat - midLat) / (spanLat * 0.5);
    const row = y * width;
    for (let x = xStart; x <= xEnd; x++) {
      const idx = row + x;
      if (areaMask.land[idx] !== 1) continue;
      const lng = ((x + 0.5) / width) * 360 - 180;
      const nx = (lng - midLng) / (spanLng * 0.5);
      const rSq = nx * nx + ny * ny;
      if (rSq > 1.25) continue;

      const radial = Math.sqrt(rSq);
      const nMain = fbm2d(nx * freq + 4.1, ny * freq + 7.3, seed, 4);
      const continentScore = nMain - radial * 0.62;
      const isIsland =
        islandShare > 0.02 &&
        radial > 0.48 &&
        radial < 0.96 &&
        fbm2d(nx * (freq * 2.1) - 3.7, ny * (freq * 2.1) + 2.9, seed + 777, 3) > islandThreshold;

      if (continentScore > 0.14 || isIsland) {
        land[idx] = 1;
        landPixels++;
      }
    }
  }

  // Fallback for very small drawn areas where discrete grid pixels missed the fractal threshold.
  return landPixels < 6 ? areaMask : { width, height, land };
}

function isPolygonalGeom(geom: Feature["geometry"] | null | undefined): geom is Polygonal {
  return geom?.type === "Polygon" || geom?.type === "MultiPolygon";
}

function isLinearGeom(geom: Feature["geometry"] | null | undefined): geom is LinearGeom {
  return geom?.type === "LineString" || geom?.type === "MultiLineString";
}

function clipCollectionPolygons(
  fc: FeatureCollection | undefined,
  mask: Polygonal
): FeatureCollection {
  if (!fc || fc.features.length === 0) return EMPTY_FC;
  const out: Feature[] = [];
  for (const feat of fc.features) {
    if (!isPolygonalGeom(feat.geometry)) continue;
    const clipped = clipPolygonToMask(feat.geometry, mask);
    if (!clipped) continue;
    out.push({ ...feat, geometry: clipped });
  }
  return { type: "FeatureCollection", features: out };
}

function clipCollectionLines(fc: FeatureCollection | undefined, mask: Polygonal): FeatureCollection {
  if (!fc || fc.features.length === 0) return EMPTY_FC;
  const out: Feature[] = [];
  for (const feat of fc.features) {
    if (!isLinearGeom(feat.geometry)) continue;
    const clipped = clipLineToMask(feat.geometry, mask);
    if (!clipped) continue;
    out.push({ ...feat, geometry: clipped });
  }
  return { type: "FeatureCollection", features: out };
}

/** Ensures every altitude feature carries canonical `ELEVATION_ZONES` metadata (`zone`, `zoneId`, `elevationMin`, `elevationMax`, `fill`). */
function canonicalizeAltitudes(
  fc: FeatureCollection,
  landFallback: Polygonal | null,
  seed: number,
  reliefStrength: number,
  surroundingElevationM: number
): FeatureCollection {
  const byZone = new Map<string, Polygonal[]>();
  const pushZone = (zoneId: string, geom: Polygonal) => {
    let list = byZone.get(zoneId);
    if (!list) {
      list = [];
      byZone.set(zoneId, list);
    }
    list.push(geom);
  };
  for (const feat of fc.features) {
    if (!isPolygonalGeom(feat.geometry)) continue;
    const rawZone =
      typeof feat.properties?.zoneId === "string"
        ? feat.properties.zoneId
        : typeof feat.properties?.zone === "string"
          ? feat.properties.zone
          : "zone_0";
    const meta = ZONE_BY_ID.get(rawZone) ?? ELEVATION_ZONES[0]!;
    pushZone(meta.zoneId, feat.geometry);
  }

  // Guarantee zone_0 covers the full generated landmass so DEM/relief never sees underwater holes on land.
  if (landFallback) {
    pushZone("zone_0", landFallback);

    // If a small patch fell between Voronoi cells and produced only zone_0, synthesize smooth interior bands.
    if (byZone.size <= 1) {
      const [minX, minY, maxX, maxY] = turfBBox({ type: "Feature", properties: {}, geometry: landFallback });
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const rx = (maxX - minX) * 0.34;
      const ry = (maxY - minY) * 0.34;
      const peakElev = surroundingElevationM + 2600 * Math.max(0.2, Math.min(1, reliefStrength));
      for (const meta of ELEVATION_ZONES) {
        if (meta.sortOrder === 0 || meta.elevationMin > peakElev) continue;
        const t = 1 - (meta.elevationMin - surroundingElevationM) / Math.max(1, peakElev - surroundingElevationM);
        const rScale = Math.max(0.14, Math.min(0.82, t * 0.78));
        const ring: [number, number][] = [];
        const steps = 20;
        for (let i = 0; i <= steps; i++) {
          const angle = (i / steps) * Math.PI * 2;
          const jitter = 0.84 + 0.32 * fbm2d(Math.cos(angle) * 2 + meta.sortOrder, Math.sin(angle) * 2, seed + meta.sortOrder * 31, 3);
          ring.push([cx + Math.cos(angle) * rx * rScale * jitter, cy + Math.sin(angle) * ry * rScale * jitter]);
        }
        ring[ring.length - 1] = [ring[0]![0], ring[0]![1]];
        const bandPoly: Polygon = { type: "Polygon", coordinates: [ring] };
        const clipped = clipPolygonToMask(bandPoly, landFallback);
        if (clipped) pushZone(meta.zoneId, clipped);
      }
    }
  }

  const features: Feature[] = [];
  for (const meta of ELEVATION_ZONES) {
    const geoms = byZone.get(meta.zoneId);
    if (!geoms || geoms.length === 0) continue;
    const merged = unionPolygons(geoms);
    if (!merged) continue;
    features.push({
      type: "Feature",
      geometry: merged,
      properties: {
        id: `patch_${seed}_${meta.zoneId}`,
        zone: meta.zoneId,
        zoneId: meta.zoneId,
        elevationMin: meta.elevationMin,
        elevationMax: meta.elevationMax,
        fill: meta.color,
        _fillColor: meta.color,
      },
    });
  }
  return { type: "FeatureCollection", features };
}

/**
 * Generates a canonical UPG v2 continent or local terrain patch strictly scoped to `input.areaPolygon`.
 */
export function generateContinentPatch(
  input: ContinentPatchInput,
  options: { meshCache?: MeshCache } = {}
): ContinentPatchResult {
  const startedAt = performance.now();
  const { mode, params } = input;
  const seed = Math.max(1, Math.floor(params.seed || 42));
  const reliefStrength = Math.max(0.15, Math.min(1, params.reliefStrength ?? 0.65));
  const mountainChains = Math.max(1, Math.min(6, Math.round(params.mountainChains ?? 2)));
  const surroundingElevationM = Math.max(0, Math.min(4000, params.surroundingElevationM ?? 150));
  const islandShare = Math.max(0, Math.min(0.5, params.islandShare ?? 0.14));
  const coastlineComplexity = Math.max(0.2, Math.min(1, params.coastlineComplexity ?? 0.6));
  const includeClimate = params.includeClimate ?? mode === "new-continent";
  const includeRivers = params.includeRivers ?? mode === "new-continent";
  const includeLakes = params.includeLakes ?? mode === "new-continent";
  const includeNations = mode === "new-continent" && Boolean(params.includeNations);
  const nationCount = Math.max(1, Math.min(24, Math.round(params.nationCount ?? 4)));

  // Compute the allowed clipping region (intersecting existing land for terrain-only, subtracting exclusions).
  let effectiveArea: Polygonal | null = input.areaPolygon;
  if (mode === "terrain-only" && input.existingLandPolygon) {
    effectiveArea = clipPolygonToMask(effectiveArea, input.existingLandPolygon);
  }
  if (effectiveArea && input.excludePolygons && input.excludePolygons.length > 0) {
    const excludeMask = unionPolygons(input.excludePolygons);
    if (excludeMask) effectiveArea = subtractArea(effectiveArea, excludeMask);
  }

  if (!effectiveArea) {
    return {
      mode,
      seed,
      layers: {
        background: EMPTY_FC,
        altitudes: EMPTY_FC,
        climate: EMPTY_FC,
        rivers: EMPTY_FC,
        lakes: EMPTY_FC,
        political: EMPTY_FC,
      },
      slots: [],
      generationMs: Math.round(performance.now() - startedAt),
      stats: { landFeatures: 0, altitudeBands: 0, climateZones: 0, rivers: 0, lakes: 0, nations: 0 },
    };
  }

  // Build the equirectangular LandMask fed into UPG v2.
  let landMask: LandMask;
  let targetClipMask: Polygonal = effectiveArea;
  if (mode === "new-continent" && input.sketchedCoastline) {
    const clippedSketch = clipPolygonToMask(input.sketchedCoastline, effectiveArea);
    targetClipMask = clippedSketch ?? effectiveArea;
    landMask = rasterizeLandMask(
      {
        background: {
          type: "FeatureCollection",
          features: [{ type: "Feature", properties: {}, geometry: targetClipMask }],
        },
      },
      512
    );
  } else if (mode === "new-continent") {
    landMask = buildFractalLandMask(effectiveArea, seed, islandShare, coastlineComplexity, 512);
  } else {
    landMask = rasterizeLandMask(
      {
        background: {
          type: "FeatureCollection",
          features: [{ type: "Feature", properties: {}, geometry: effectiveArea }],
        },
      },
      512
    );
  }

  const worldParams: Partial<WorldGenParams> = {
    seed,
    cellCount: params.cellCount ?? 6000,
    lloydIterations: 2,
    plateCount: Math.max(6, Math.min(18, 6 + mountainChains * 2)),
    terrainRoughness: reliefStrength,
    coastlineComplexity,
    islandShare,
    hasRivers: includeRivers,
    hasLakes: includeLakes,
    hasIcecaps: false,
    countryCountRange: [nationCount, nationCount],
  };

  const generated = generateWorld(worldParams, undefined, {
    landMask,
    keepBorders: !includeNations,
    meshCache: options.meshCache,
  });

  const background =
    mode === "new-continent"
      ? clipCollectionPolygons(generated.layers.background, targetClipMask)
      : EMPTY_FC;

  // If UPG v2's coarse mesh clipped away a tiny sketched island, preserve the sketched coastline cleanly.
  const finalBackground: FeatureCollection =
    mode === "new-continent" && background.features.length === 0
      ? {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: targetClipMask,
              properties: { id: `continent_${seed}`, type: "continent", fill: "#e8e5da", _fillColor: "#e8e5da" },
            },
          ],
        }
      : background;

  const landClip =
    mode === "new-continent"
      ? unionPolygons(
          finalBackground.features.flatMap((f) => (isPolygonalGeom(f.geometry) ? [f.geometry] : []))
        ) ?? targetClipMask
      : effectiveArea;

  const rawAltitudes = clipCollectionPolygons(generated.layers.altitudes, landClip);
  const altitudes = canonicalizeAltitudes(
    rawAltitudes,
    landClip,
    seed,
    reliefStrength,
    surroundingElevationM
  );
  const climate = includeClimate ? clipCollectionPolygons(generated.layers.climate, landClip) : EMPTY_FC;
  const rivers = includeRivers ? clipCollectionLines(generated.layers.rivers, landClip) : EMPTY_FC;
  const lakes = includeLakes ? clipCollectionPolygons(generated.layers.lakes, landClip) : EMPTY_FC;
  const political = includeNations ? clipCollectionPolygons(generated.layers.political, landClip) : EMPTY_FC;

  const keptSlotKeys = new Set(
    political.features.flatMap((f) => (typeof f.properties?.slotKey === "string" ? [f.properties.slotKey] : []))
  );
  const slots = includeNations
    ? generated.slots.filter((s) => keptSlotKeys.has(s.key))
    : [];

  return {
    mode,
    seed,
    layers: {
      background: finalBackground,
      altitudes,
      climate,
      rivers,
      lakes,
      political,
    },
    slots,
    generationMs: Math.round(performance.now() - startedAt),
    stats: {
      landFeatures: finalBackground.features.length,
      altitudeBands: altitudes.features.length,
      climateZones: climate.features.length,
      rivers: rivers.features.length,
      lakes: lakes.features.length,
      nations: political.features.length,
    },
  };
}
