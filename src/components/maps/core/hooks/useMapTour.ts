import { useState, useEffect, useCallback, useRef, type RefObject } from "react";
import type { ProjectionMode } from "~/lib/maps/map-config";
import type { IxWorldMapRef, MapLayerData, SelectedCountry } from "../IxWorldMap";

export interface TourStep {
  name: string;
  fallbackBlurb: string;
  camera: {
    center: [number, number];
    zoom: number;
    pitch: number;
    bearing: number;
  };
}

const step = (
  name: string,
  fallbackBlurb: string,
  center: [number, number],
  zoom: number,
  pitch: number,
  bearing: number
): TourStep => ({ name, fallbackBlurb, camera: { center, zoom, pitch, bearing } });

const TOUR_STEPS: TourStep[] = [
  step(
    "Caphiria",
    "Sarpedon's preeminent empire, characterized by its classical military heritage and administrative centralization.",
    [26.3626, -19.6347],
    4.2,
    45,
    15
  ),
  step(
    "Fiannria",
    "A historic maritime gateway in Levantia, pivotal in regional trade corridors across the Kilikas Sea.",
    [63.5578, 41.064],
    4.8,
    35,
    -20
  ),
  step(
    "Faneria",
    "Located on the Gallia Magna coast of Levantia, an industrial powerhouse built on engineering and maritime commerce.",
    [50.6548, 45.2802],
    5.0,
    40,
    30
  ),
  step(
    "Kiravia",
    "The expansive northern state of Kiroborea, boasting massive natural resource industries and high technological research hubs.",
    [-22.2237, 53.5878],
    4.5,
    50,
    45
  ),
  step(
    "Tierrador",
    "The gateway of South Crona, critical for agricultural exports and raw mineral shipping routes.",
    [-86.3198, 3.0441],
    4.4,
    30,
    -15
  ),
  step(
    "Daxia",
    "Audonia's southern trading hub, dominating commerce in the Levantine Ocean and Southeast Asian routes.",
    [164.8931, -8.881],
    4.6,
    45,
    25
  ),
];

const WORLD_VIEW = { center: [56.1842, 0] as [number, number], zoom: 1.8, pitch: 0, bearing: 0 };

export type TourState = "idle" | "intro" | "flying" | "paused_at_step" | "outro" | "completed";

interface UseMapTourProps {
  mapRef: RefObject<IxWorldMapRef | null>;
  projectionMode: ProjectionMode;
  setProjectionMode: (mode: ProjectionMode) => void;
  setSelectedCountry: (country: SelectedCountry | null) => void;
  mapLayers?: MapLayerData[];
}

export function useMapTour({
  mapRef,
  projectionMode,
  setProjectionMode,
  setSelectedCountry,
  mapLayers,
}: UseMapTourProps) {
  const [tourState, setTourState] = useState<TourState>("idle");
  const [currentStepIndex, setCurrentStepIndex] = useState<number>(0);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);

  const savedProjectionMode = useRef<ProjectionMode | null>(null);
  // Tracks the active camera flight so interrupted flights' synchronous `moveend` events are ignored.
  const flightSeqRef = useRef(0);
  const expectingSeqRef = useRef<number | null>(null);

  const flyToStepIndex = useCallback(
    (idx: number) => {
      const stop = TOUR_STEPS[idx];
      const map = mapRef.current?.getMap();
      setTourState("flying");
      setCurrentStepIndex(idx);
      setProgress(0);
      if (!map || !stop) return;

      // Prefer the country's live centroid over the hard-coded camera centre.
      const name = stop.name.toLowerCase();
      const props = mapLayers
        ?.find((l) => l.type === "political")
        ?.data?.features?.find((f) => {
          const id = typeof f.properties?._id === "string" ? f.properties._id.toLowerCase() : "";
          const disp =
            typeof f.properties?._displayName === "string"
              ? f.properties._displayName.toLowerCase()
              : "";
          return id === name || disp === name;
        })?.properties;
      const lng = props?._centroidLng;
      const lat = props?._centroidLat;
      const hasCentroid =
        typeof lng === "number" &&
        typeof lat === "number" &&
        Number.isFinite(lng) &&
        Number.isFinite(lat) &&
        !(lng === 0 && lat === 0);

      const seq = ++flightSeqRef.current;
      expectingSeqRef.current = null;
      map.stop();
      expectingSeqRef.current = seq;
      map.flyTo({
        center: hasCentroid ? [lng, lat] : stop.camera.center,
        zoom: stop.camera.zoom,
        pitch: stop.camera.pitch,
        bearing: stop.camera.bearing,
        speed: 0.8, // cinematic speed
        essential: true,
      });
    },
    [mapRef, mapLayers]
  );

  const startTour = useCallback(() => {
    const map = mapRef.current?.getMap();
    if (!map) return;

    // Remember the projection to restore on exit; the tour runs in dynamic (globe at low zoom)
    savedProjectionMode.current = projectionMode;
    setProjectionMode("dynamic");
    setSelectedCountry(null);
    setCurrentStepIndex(0);
    setProgress(0);
    setIsPaused(false);

    // If the camera is already resting at WORLD_VIEW, MapLibre skips firing `moveend` — go straight to step 0.
    const center = map.getCenter();
    const alreadyAtWorld =
      Math.hypot(center.lng - WORLD_VIEW.center[0], center.lat - WORLD_VIEW.center[1]) < 0.05 &&
      Math.abs(map.getZoom() - WORLD_VIEW.zoom) < 0.05 &&
      map.getPitch() < 1 &&
      Math.abs(map.getBearing()) < 1;
    if (alreadyAtWorld) {
      flyToStepIndex(0);
      return;
    }

    setTourState("intro");
    const seq = ++flightSeqRef.current;
    expectingSeqRef.current = null;
    map.stop();
    expectingSeqRef.current = seq;
    map.flyTo({ ...WORLD_VIEW, speed: 1.0, essential: true });
  }, [projectionMode, setProjectionMode, setSelectedCountry, mapRef, flyToStepIndex]);

  const exitTour = useCallback(() => {
    flightSeqRef.current++;
    expectingSeqRef.current = null;
    setTourState("idle");
    setProgress(0);
    setIsPaused(false);

    // Restore saved projection
    if (savedProjectionMode.current) {
      setProjectionMode(savedProjectionMode.current);
    }

    mapRef.current?.getMap()?.flyTo({ pitch: 0, bearing: 0, speed: 1.2, essential: true });
  }, [setProjectionMode, mapRef]);

  const nextStep = useCallback(() => {
    if (currentStepIndex < TOUR_STEPS.length - 1) {
      flyToStepIndex(currentStepIndex + 1);
    } else {
      // Outro sequence
      setTourState("outro");
      setProgress(0);
      const map = mapRef.current?.getMap();
      if (!map) return;
      const seq = ++flightSeqRef.current;
      expectingSeqRef.current = null;
      map.stop();
      expectingSeqRef.current = seq;
      map.flyTo({ ...WORLD_VIEW, speed: 0.7, essential: true });
    }
  }, [currentStepIndex, flyToStepIndex, mapRef]);

  const prevStep = useCallback(() => {
    if (currentStepIndex > 0) {
      flyToStepIndex(currentStepIndex - 1);
    }
  }, [currentStepIndex, flyToStepIndex]);

  const togglePause = useCallback(() => setIsPaused((p) => !p), []);

  // Listen to MapLibre transition end events and pause cleanly if the user grabs the camera mid-flight
  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map || tourState === "idle") return;

    const handleMoveStart = (e: { originalEvent?: Event }) => {
      if (!e.originalEvent) return;
      expectingSeqRef.current = null;
      setIsPaused(true);
    };

    const handleMoveEnd = () => {
      if (expectingSeqRef.current !== flightSeqRef.current) return;
      expectingSeqRef.current = null;
      if (tourState === "intro") {
        // Intro zoom out is complete, fly to first country
        flyToStepIndex(0);
      } else if (tourState === "flying") {
        // Step zoom/pan is complete, show info blurb and count down
        setTourState("paused_at_step");
        setProgress(0);
      } else if (tourState === "outro") {
        // Outro zoom out is complete, finish
        setTourState("idle");
        if (savedProjectionMode.current) {
          setProjectionMode(savedProjectionMode.current);
        }
      }
    };

    map.on("movestart", handleMoveStart);
    map.on("moveend", handleMoveEnd);
    return () => {
      map.off("movestart", handleMoveStart);
      map.off("moveend", handleMoveEnd);
    };
  }, [mapRef, tourState, flyToStepIndex, setProjectionMode]);

  // Timed transition progress bar logic (advance outside React state updater to avoid render-phase side effects)
  const progressRef = useRef(0);
  useEffect(() => {
    progressRef.current = progress;
  }, [progress]);

  useEffect(() => {
    if (tourState !== "paused_at_step" || isPaused) return;

    const intervalMs = 100;
    const durationMs = 6000; // 6 seconds pause per country
    const stepProgress = (intervalMs / durationMs) * 100;

    const timer = setInterval(() => {
      const next = progressRef.current + stepProgress;
      if (next >= 100) {
        clearInterval(timer);
        progressRef.current = 100;
        setProgress(100);
        nextStep();
        return;
      }
      progressRef.current = next;
      setProgress(next);
    }, intervalMs);

    return () => clearInterval(timer);
  }, [tourState, isPaused, nextStep]);

  const currentStepData = TOUR_STEPS[currentStepIndex] || null;

  return {
    tourState,
    currentStepIndex,
    isPaused,
    progress,
    startTour,
    exitTour,
    nextStep,
    prevStep,
    togglePause,
    currentStepData,
    totalSteps: TOUR_STEPS.length,
  };
}
