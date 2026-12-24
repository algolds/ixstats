"use client";

import type { Feature } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { Pt, ScreenPt } from "~/lib/maps/editor/drawing/sketch";
import { unwrapNear } from "~/lib/maps/planet";
import { isEditorConfirmOpen } from "../components/EditorConfirmDialog";
import { isKeyboardInputTarget, isOverlayElementFocused } from "./drag-utils";

/** Pixels the rotate handle sits above the top edge of a selection box. */
export const ROTATE_OFFSET_PX = 28;

const CHIP_CLASS =
  "pointer-events-none absolute z-10 rounded-sm bg-popover px-1.5 py-0.5 text-caption-1 text-foreground tabular-nums shadow-sm";

/** Reads a CSS custom property from `:root` with a safe SSR/test fallback. */
export function cssToken(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** Creates a tagged GeoJSON feature for an editor overlay source. */
export function overlayFeature(
  role: string,
  geometry: Feature["geometry"],
  props: object = {}
): Feature {
  return { type: "Feature", properties: { role, ...props }, geometry };
}

export function toGeoPt(map: MapLibreMap, p: ScreenPt): Pt {
  const ll = map.unproject([p.x, p.y]);
  return [ll.lng, ll.lat];
}

export function toScreenPt(map: MapLibreMap, p: Pt): ScreenPt {
  return map.project(p);
}

/** Unwraps each point next to the one before so polylines and selection boxes stay continuous across ±180°. */
export function chainUnwrapped(points: readonly Pt[], after: Pt | undefined): Pt[] {
  let prev = after?.[0];
  return points.map(([lng, lat]) => {
    const next = unwrapNear(lng, prev);
    prev = next;
    return [next, lat];
  });
}

export interface ProjectedBox {
  corners: [ScreenPt, ScreenPt, ScreenPt, ScreenPt];
  rotate: ScreenPt;
}

/** Computes screen-space corners `[NW, NE, SE, SW]` and top rotate handle from already-projected points. */
export function screenBoxFromProjected(projected: readonly ScreenPt[]): ProjectedBox {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of projected) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  return {
    corners: [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ],
    rotate: { x: (x0 + x1) / 2, y: y0 - ROTATE_OFFSET_PX },
  };
}

/**
 * Converts a screen-space selection box + rotate handle into seam-unwrapped GeoJSON overlay features,
 * skipping rendering cleanly when unprojection lands off a globe limb (non-finite).
 */
export function buildBoxFeatures(
  map: MapLibreMap,
  corners: readonly ScreenPt[],
  rotate: ScreenPt | null,
  anchor: Pt,
  rotateRole: "handle" | "rotate" = "handle"
): Feature[] {
  if (corners.length < 4 || !rotate) return [];
  const geo = chainUnwrapped(
    corners.map((c) => toGeoPt(map, c)),
    anchor
  );
  const [topMid, handle] = chainUnwrapped(
    [toGeoPt(map, { x: rotate.x, y: corners[0]!.y }), toGeoPt(map, rotate)],
    anchor
  );
  if (
    !geo.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])) ||
    !topMid ||
    !handle ||
    !Number.isFinite(topMid[0]) ||
    !Number.isFinite(handle[0])
  ) {
    return [];
  }
  return [
    overlayFeature("box", { type: "LineString", coordinates: [...geo, geo[0]!] }),
    overlayFeature("box", { type: "LineString", coordinates: [topMid, handle] }),
    ...geo.map((c) => overlayFeature("handle", { type: "Point", coordinates: c })),
    overlayFeature(rotateRole, { type: "Point", coordinates: handle }),
  ];
}

/**
 * Guards `styledata` mount callbacks against re-entrancy when `addSource`/`addLayer` fires `styledata`.
 * Kept at module scope so React Compiler optimizes the calling hooks (which skip inline `try/finally`).
 */
export function guardReentry(fn: () => void): () => void {
  let active = false;
  return () => {
    if (active) return;
    active = true;
    try {
      fn();
    } finally {
      active = false;
    }
  };
}

/** Safely removes an overlay's layers and GeoJSON source on unmount or style teardown. */
export function unmountOverlayLayers(
  map: MapLibreMap,
  sourceId: string,
  layerIds: readonly string[]
): void {
  try {
    for (const id of layerIds) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(sourceId)) map.removeSource(sourceId);
  } catch {
    // Style is being torn down
  }
}

export interface OverlayChip {
  el: HTMLDivElement;
  set: (text: string, at?: ScreenPt) => void;
  hide: () => void;
  remove: () => void;
}

/** Mounts a floating tabular-nums readout chip onto the MapLibre container. */
export function mountOverlayChip(map: MapLibreMap): OverlayChip {
  const el = document.createElement("div");
  el.className = CHIP_CLASS;
  el.style.left = "0";
  el.style.top = "0";
  el.style.display = "none";
  map.getContainer().appendChild(el);
  return {
    el,
    set(text: string, at?: ScreenPt) {
      el.textContent = text;
      el.style.display = text && at ? "" : "none";
      if (at) el.style.transform = `translate(${at.x + 14}px, ${at.y + 14}px)`;
    },
    hide() {
      el.style.display = "none";
    },
    remove() {
      el.remove();
    },
  };
}

/** Temporarily disables MapLibre double-click zoom and returns a cleanup function restoring prior state. */
export function suspendDoubleClickZoom(map: MapLibreMap): () => void {
  const wasOn = map.doubleClickZoom.isEnabled();
  map.doubleClickZoom.disable();
  return () => {
    if (wasOn) map.doubleClickZoom.enable();
  };
}

/** True when a modal, confirmation dialog, Radix menu/popover, IME, or text input owns the keyboard event. */
export function isOverlayKeyBlocked(e: KeyboardEvent): boolean {
  return (
    e.defaultPrevented ||
    e.isComposing ||
    isEditorConfirmOpen() ||
    isOverlayElementFocused() ||
    isKeyboardInputTarget(e.target)
  );
}
