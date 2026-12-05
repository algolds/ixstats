import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import type { GeoJSONSource } from "maplibre-gl";
import type { IxWorldMapRef } from "../IxWorldMap";
import {
  MEASURE_SOURCE_ID,
  addMeasureLayers,
  bindMeasureInteractions,
  buildMeasureFeatures,
  hasMeasureLayers,
  measurePerimeterKm,
  measureTotalKm,
  removeMeasureLayers,
  type MeasureMode,
} from "../utils/measure-helpers";
import { sphericalRingAreaSqKm } from "~/lib/maps/planet";
import { guardReentry, isOverlayKeyBlocked } from "~/components/maps/shared/overlay-primitives";

type Coord = [number, number];

interface UseMeasureToolStateOptions {
  mapRef: React.RefObject<IxWorldMapRef | null>;
  onActiveChange?: (active: boolean) => void;
  /** The realm's planet radius (km); distances and areas are measured on it. */
  radiusKm?: number;
}

export function useMeasureToolState({
  mapRef,
  onActiveChange,
  radiusKm,
}: UseMeasureToolStateOptions) {
  const [active, setActive] = useState(false);
  const [points, setPoints] = useState<Coord[]>([]);
  const [mode, setMode] = useState<MeasureMode>("distance");
  const totalDistance = useMemo(() => measureTotalKm(points, radiusKm), [points, radiusKm]);
  const areaSqKm = useMemo(() => sphericalRingAreaSqKm(points, radiusKm), [points, radiusKm]);
  const perimeterKm = useMemo(() => measurePerimeterKm(points, radiusKm), [points, radiusKm]);
  const draggingIndexRef = useRef<number | null>(null);
  const pointsRef = useRef<Coord[]>([]);
  const activeRef = useRef(false);

  // oxlint-disable-next-line
  pointsRef.current = points;
  // oxlint-disable-next-line
  activeRef.current = active;

  const onActiveChangeRef = useRef(onActiveChange);
  useEffect(() => {
    onActiveChangeRef.current = onActiveChange;
  }, [onActiveChange]);

  useEffect(() => {
    onActiveChange?.(active);
  }, [active, onActiveChange]);

  // Reset parent measuring state if MeasureTool unmounts while active (e.g. entering World Editor).
  useEffect(() => {
    return () => {
      if (activeRef.current) onActiveChangeRef.current?.(false);
    };
  }, []);

  const updateMapLayers = useCallback(
    (pts: Coord[]) => {
      const source = mapRef.current?.getMap()?.getSource(MEASURE_SOURCE_ID) as
        GeoJSONSource | undefined;
      source?.setData({
        type: "FeatureCollection",
        features: buildMeasureFeatures(pts, radiusKm, mode),
      });
    },
    [mapRef, radiusKm, mode]
  );

  // Switching between distance and area keeps the points and redraws them in the new mode.
  useEffect(() => {
    if (activeRef.current) updateMapLayers(pointsRef.current);
  }, [updateMapLayers]);

  const clearPoints = useCallback(() => {
    setPoints([]);
    pointsRef.current = [];
    draggingIndexRef.current = null;
    updateMapLayers([]);
  }, [updateMapLayers]);

  const removeLayers = useCallback(() => {
    const map = mapRef.current?.getMap();
    if (map?.getStyle()) removeMeasureLayers(map);
  }, [mapRef]);

  const deactivate = useCallback(() => {
    clearPoints();
    removeLayers();
    setActive(false);
  }, [clearPoints, removeLayers]);

  // Set up map sources/layers when activated and re-mount across style swaps
  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map || !active) return;

    const mountInitial = () => {
      if (!map.getStyle()) return;
      addMeasureLayers(map);
      // A measurement started at a point (startAt) has its first point before the layers exist
      updateMapLayers(pointsRef.current);
    };

    const ensureMountedOnStyle = guardReentry(() => {
      if (!map.getStyle() || hasMeasureLayers(map)) return;
      mountInitial();
    });

    mountInitial();
    map.on("styledata", ensureMountedOnStyle);

    return () => {
      map.off("styledata", ensureMountedOnStyle);
      if (map.getStyle()) removeLayers();
    };
  }, [active, mapRef, removeLayers, updateMapLayers]);

  // Click + drag handlers
  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map || !active) return;

    // Dragging a vertex fires mousemove/touchmove faster than the screen refreshes; apply the
    // latest points once per animation frame (one state update + one setData) instead of per event.
    let frame = 0;
    const flush = () => {
      frame = 0;
      setPoints(pointsRef.current);
      updateMapLayers(pointsRef.current);
    };
    const applyUpdate = (pts: Coord[]) => {
      pointsRef.current = pts;
      if (!frame) frame = requestAnimationFrame(flush);
    };

    const unbind = bindMeasureInteractions(map, { pointsRef, draggingIndexRef, applyUpdate });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      unbind();
    };
  }, [active, mapRef, updateMapLayers]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isOverlayKeyBlocked(e)) return;
      // Leave browser/OS shortcuts (Ctrl/Cmd+M minimises on macOS) alone.
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        if (activeRef.current) deactivate();
        else setActive(true);
      }

      if (e.key === "Escape" && activeRef.current) {
        e.preventDefault();
        // First Esc clears the points; a second one (nothing left to clear) deactivates.
        if (pointsRef.current.length > 0) clearPoints();
        else deactivate();
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deactivate, clearPoints]);

  const handleToggle = useCallback(() => {
    if (active) deactivate();
    else setActive(true);
  }, [active, deactivate]);

  /** Start a new measurement with `start` as its first point (the map's "Measure from here"). */
  const startAt = (start: Coord) => {
    pointsRef.current = [start];
    setPoints([start]);
    if (active) updateMapLayers([start]);
    else setActive(true);
  };

  return {
    active,
    mode,
    setMode,
    points,
    totalDistance,
    areaSqKm,
    perimeterKm,
    clearPoints,
    handleToggle,
    startAt,
  };
}
