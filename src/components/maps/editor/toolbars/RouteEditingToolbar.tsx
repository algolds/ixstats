import React, { useMemo } from "react";
import { Button } from "~/components/ui/button";
import type { EditorMode, EditorFeature } from "~/hooks/useMapEditor";
import { calculateRouteTravelTime, type LngLat } from "~/lib/economy/travel-time";
import { polylineLengthKm } from "~/lib/maps/geo-math";

interface RouteEditingToolbarProps {
  mode: EditorMode;
  onRouteEditCommit?: () => void;
  onRouteEditCancel?: () => void;
  /** Waypoints of the route being drawn (add-route mode). */
  routeWaypoints?: LngLat[];
  /** Route type picked for the route being drawn. */
  drawRouteType?: string;
  /** Vertices of the route being edited (edit-route mode). */
  editingRouteVertices?: LngLat[];
  /** The route being edited; supplies its type and speed. */
  editingRoute?: EditorFeature | null;
}

interface RouteEstimate {
  time: string;
  detail: string;
}

function editingRouteType(route?: EditorFeature | null): string | null {
  const value = route?.properties.routeType;
  return typeof value === "string" ? value : null;
}

function editingRouteSpeed(route?: EditorFeature | null): number | null {
  const value = Number(route?.properties.speedKmh);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Live length and travel-time estimate; sea routes include currents and prevailing winds. */
function estimateRoute(
  vertices: LngLat[] | undefined,
  routeType: string | null | undefined,
  speedKmh: number | null
): RouteEstimate | null {
  if (!vertices || vertices.length < 2) return null;
  const lengthKm = polylineLengthKm(vertices);
  const result = calculateRouteTravelTime({ lengthKm, routeType, speedKmh, seaPath: vertices });
  const parts = [`${Math.round(lengthKm).toLocaleString()} km`];
  if (result.sea) parts.push(`${result.sea.averageSpeedKmh.toFixed(1)} km/h avg`);
  return { time: result.formattedTime, detail: parts.join(" · ") };
}

function EstimateText({ estimate }: { estimate: RouteEstimate }) {
  return (
    <span
      className="text-label text-footnote px-2 whitespace-nowrap tabular-nums"
      aria-live="polite"
    >
      ≈ {estimate.time}
      <span className="text-label-secondary hidden sm:inline"> · {estimate.detail}</span>
    </span>
  );
}

export function RouteEditingToolbar({
  mode,
  onRouteEditCommit,
  onRouteEditCancel,
  routeWaypoints,
  drawRouteType,
  editingRouteVertices,
  editingRoute,
}: RouteEditingToolbarProps) {
  const estimate = useMemo(() => {
    if (mode === "add-route") return estimateRoute(routeWaypoints, drawRouteType, null);
    if (mode === "edit-route") {
      return estimateRoute(
        editingRouteVertices,
        editingRouteType(editingRoute),
        editingRouteSpeed(editingRoute)
      );
    }
    return null;
  }, [mode, routeWaypoints, drawRouteType, editingRouteVertices, editingRoute]);

  if (mode === "add-route") {
    if (!estimate) return null;
    return <EstimateText estimate={estimate} />;
  }

  if (mode !== "edit-route") return null;

  return (
    <>
      {estimate && <EstimateText estimate={estimate} />}
      <div className="order-last ml-auto flex gap-2">
        <Button variant="ghost" size="sm" onClick={onRouteEditCancel}>
          Cancel
        </Button>
        <Button size="sm" onClick={onRouteEditCommit}>
          Save path
        </Button>
      </div>
    </>
  );
}
