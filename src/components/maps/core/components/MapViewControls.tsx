"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { Navigator, Position } from "iconoir-react";
import type { Map as MapLibreMap } from "maplibre-gl";
import { Button } from "~/components/ui/button";
import { EditorZoomControls } from "~/components/maps/editor/components/EditorZoomControls";
import { cn } from "~/lib/utils/cn";
import { CLEAR_OF_MAP_CARD } from "~/lib/maps/map-card-layout";

const BUTTON = "text-label-secondary hover:text-label max-sm:size-11";

const isTurned = (map: MapLibreMap) => map.getPitch() > 0.5 || Math.abs(map.getBearing()) > 0.5;

/** Points north while the map is turned or tilted; a press levels the camera. The needle turns without a render. */
function CompassButton({ map }: { map: MapLibreMap }) {
  const needle = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const point = () => {
      if (needle.current) needle.current.style.transform = `rotate(${-map.getBearing()}deg)`;
    };
    point();
    map.on("rotate", point);
    return () => {
      map.off("rotate", point);
    };
  }, [map]);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      onClick={() => map.easeTo({ pitch: 0, bearing: 0, duration: 400 })}
      title="Level the map, north up"
      aria-label="Level the map, north up"
      className={BUTTON}
    >
      <span ref={needle} className="flex">
        <Navigator aria-hidden />
      </span>
    </Button>
  );
}

interface MapViewControlsProps {
  map: MapLibreMap;
  /** Present when the viewer has a nation. */
  onGoToMyNation?: () => void;
  sidePanelOpen: boolean;
}

/** The viewer's camera buttons on the right edge: zoom, the viewer's nation, and a compass while the map is turned. */
export function MapViewControls({ map, onGoToMyNation, sidePanelOpen }: MapViewControlsProps) {
  const turned = useSyncExternalStore(
    (changed) => {
      map.on("rotate", changed);
      map.on("pitch", changed);
      return () => {
        map.off("rotate", changed);
        map.off("pitch", changed);
      };
    },
    () => isTurned(map),
    () => false
  );
  return (
    <EditorZoomControls
      map={map}
      buttonClassName="max-sm:size-11"
      className={cn(
        "absolute top-1/2 right-4 z-10 -translate-y-1/2",
        sidePanelOpen && ["max-sm:hidden", CLEAR_OF_MAP_CARD]
      )}
    >
      {onGoToMyNation && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onGoToMyNation}
          title="Go to my nation"
          aria-label="Go to my nation"
          className={BUTTON}
        >
          <Position aria-hidden />
        </Button>
      )}
      {turned && <CompassButton map={map} />}
    </EditorZoomControls>
  );
}
