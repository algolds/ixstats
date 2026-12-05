"use client";

import { useEffect, useMemo, useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import type { Feature, FeatureCollection, Polygon, MultiPolygon } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { booleanPointInPolygon } from "@turf/boolean-point-in-polygon";
import { intersect } from "@turf/intersect";
import { useDecodedMapLayers } from "~/hooks/useMapLayerData";
import { getSnapEnabled } from "~/lib/maps/editor-prefs";
import { edgeMidpoints, sketchArea, type Pt, type SnapHit } from "~/lib/maps/editor/drawing/sketch";
import { api } from "~/trpc/react";
import { getGenericBBox, nearestLayerPoint, prebuildGrids } from "../utils/map-helpers";
import { traceAlong } from "../utils/terrain-trace";
import type { SketchRequest } from "./building-types";

/** The layers a sketch snaps to: the coast (land outlines), nation borders and rivers. */
const SNAP_LAYERS = ["background", "political", "rivers"] as const;
/** Drainage lines a drawn river follows: catchments from this size (Earth-scaled) up. */
const DRAINAGE_MIN_KM2 = 5000;
/** Traced points sit on the line, so the trace looks only very near it. */
const TRACE_RATIO = 0.1;

type Bbox = [number, number, number, number];
type Area = Polygon | MultiPolygon;

const within = (p: Pt, b: ReturnType<typeof getGenericBBox>) =>
  p[0] >= b.minLng && p[0] <= b.maxLng && p[1] >= b.minLat && p[1] <= b.maxLat;

const wrapLng = (lng: number) => {
  let w = ((((lng + 180) % 360) + 360) % 360) - 180;
  if (w === -180 && lng > 0) w = 180;
  return w;
};

const MAX_SEA_SAMPLES = 120;

/** True when `p` is inside any area of `fc`. */
function inAny(p: Pt, fc: FeatureCollection): boolean {
  const wrapped: Pt = [wrapLng(p[0]), p[1]];
  return fc.features.some(
    (f) =>
      (f.geometry?.type === "Polygon" || f.geometry?.type === "MultiPolygon") &&
      within(wrapped, getGenericBBox(f.geometry)) &&
      booleanPointInPolygon(wrapped, f as Feature<Area>)
  );
}

/** A border's points and edge midpoints that are at sea (sampled, capped so coast-traced borders stay fast). */
export function borderAtSea(points: readonly Pt[], land: FeatureCollection): boolean {
  if (land.features.length === 0 || points.length === 0) return false;
  const all = [...points, ...edgeMidpoints(points, "polygon").map((m) => m.at)];
  if (all.length <= MAX_SEA_SAMPLES) return all.some((p) => !inAny(p, land));
  const step = all.length / MAX_SEA_SAMPLES;
  for (let i = 0; i < MAX_SEA_SAMPLES; i++) {
    if (!inAny(all[Math.floor(i * step)]!, land)) return true;
  }
  return false;
}

/** True when the area overlaps a nation linked to a country (claimed land). */
export function touchesClaimed(points: readonly Pt[], political: FeatureCollection): boolean {
  const area = sketchArea(points);
  if (!area) return false;
  const box = getGenericBBox(area);
  return political.features.some((f) => {
    if (!f.properties?._countryId || !f.geometry) return false;
    if (f.geometry.type !== "Polygon" && f.geometry.type !== "MultiPolygon") return false;
    const b = getGenericBBox(f.geometry);
    if (
      b.minLng > box.maxLng ||
      b.maxLng < box.minLng ||
      b.minLat > box.maxLat ||
      b.maxLat < box.minLat
    )
      return false;
    try {
      return (
        intersect({
          type: "FeatureCollection",
          features: [{ type: "Feature", properties: {}, geometry: area }, f as Feature<Area>],
        }) !== null
      );
    } catch {
      return false;
    }
  });
}

/** The view rounded out to a 5° grid (so small pans keep the same query); the whole world across ±180. */
function viewBbox(map: MapLibreMap): Bbox {
  const b = map.getBounds();
  const [w, s, e, n] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  if (e - w >= 360 || w < -180 || e > 180) return [-180, -90, 180, 90];
  const out = (v: number, dir: 1 | -1) => (dir < 0 ? Math.floor(v / 5) * 5 : Math.ceil(v / 5) * 5);
  return [
    Math.max(-180, out(w, -1)),
    Math.max(-90, out(s, -1)),
    Math.min(180, out(e, 1)),
    Math.min(90, out(n, 1)),
  ];
}

/** The stored drainage lines in view, while `enabled` (a river is being drawn). */
function useDrainageLines(
  map: MapLibreMap | null | undefined,
  realm: string | undefined,
  enabled: boolean
): FeatureCollection | null {
  const [bbox, setBbox] = useState<Bbox | null>(null);
  useEffect(() => {
    if (!map || !enabled) return;
    const update = () =>
      setBbox((prev) => {
        const next = viewBbox(map);
        return prev &&
          prev[0] === next[0] &&
          prev[1] === next[1] &&
          prev[2] === next[2] &&
          prev[3] === next[3]
          ? prev
          : next;
      });
    update();
    map.on("moveend", update);
    return () => {
      map.off("moveend", update);
    };
  }, [map, enabled]);
  const query = api.geoEditor.drainageLines.useQuery(
    { realm, bbox: bbox ?? [-180, -90, 180, 90], minAreaKm2: DRAINAGE_MIN_KM2 },
    { enabled: enabled && !!bbox, staleTime: Infinity, placeholderData: keepPreviousData }
  );
  const data = enabled && query.data?.status === "ready" ? query.data : null;
  // Stable FeatureCollection reference so `WeakMap<FeatureCollection, SegmentGrid>` stays warm
  return useMemo(
    () =>
      data
        ? {
            type: "FeatureCollection",
            features: data.lines.map((coordinates) => ({
              type: "Feature",
              properties: {},
              geometry: { type: "LineString", coordinates },
            })),
          }
        : null,
    [data]
  );
}

/**
 * What the drawing engine snaps and traces to for the shape being drawn: coast, borders and rivers, and for a river
 * the stored drainage (so it runs down the valleys); areas trace along the coast between snapped clicks. Also the
 * land warnings for the bar.
 */
export function useSketchSnapping({
  map,
  realm,
  target,
  points,
  editing,
  newContinent,
}: {
  map: MapLibreMap | null | undefined;
  realm: string | undefined;
  target: SketchRequest | null;
  points: readonly Pt[];
  /** The shape is finished: the land warnings are worked out only then. */
  editing: boolean;
  /** The Continent creator makes a new continent (not terrain only). */
  newContinent: boolean;
}) {
  const { layers } = useDecodedMapLayers({ layers: SNAP_LAYERS, realm, enabled: !!target });
  const river = target?.waterKind === "river";
  const drainage = useDrainageLines(map, realm, river);

  const sources = [
    ...(drainage ? [{ key: "valley floor", data: drainage }] : []),
    ...(layers?.background ? [{ key: "coast", data: layers.background }] : []),
    ...(layers?.political && !river ? [{ key: "border", data: layers.political }] : []),
    ...(layers?.rivers ? [{ key: "river", data: layers.rivers }] : []),
  ];
  const traceable = river
    ? drainage
      ? [drainage]
      : []
    : target?.kind === "polygon" && layers?.background
      ? [layers.background]
      : [];

  // Index the layers before the first snap, so the first hover never stalls
  useEffect(() => prebuildGrids(sources.map((s) => s.data)), [layers, drainage]);

  const snap = (p: Pt, toleranceDeg: number): SnapHit | null => {
    if (!getSnapEnabled()) return null;
    const hit = nearestLayerPoint(p, sources, toleranceDeg);
    return hit && { point: hit.point, label: hit.key };
  };
  const trace = (from: Pt, to: Pt, toleranceDeg: number): Pt[] =>
    traceAlong(from, to, traceable, toleranceDeg * TRACE_RATIO).map((q) => [q[0]!, q[1]!]);

  const checks = editing && points.length >= 3;
  const notice =
    checks &&
    target?.tab === "nation" &&
    layers?.background &&
    borderAtSea(points, layers.background)
      ? "Part of the border is at sea. Apply cuts it at the coast."
      : checks &&
          target?.tab === "continent" &&
          newContinent &&
          layers?.political &&
          touchesClaimed(points, layers.political)
        ? "The area touches claimed land. Claimed nations are kept as they are."
        : null;

  return { snap, trace, notice };
}
