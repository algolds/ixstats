"use client";

import { useEffect, useRef } from "react";
import { useFacetReducedMotion } from "~/components/providers/FacetMotionConfig";
import { startDrift } from "~/lib/particles/drift-canvas";
import * as SVG from "~/lib/particles/svg-data";
import { cn } from "~/lib/utils";

export interface CosmeticParticlesProps {
  style?: string;
  containerType: "frame" | "glow";
  className?: string;
}

const SHAPES: Partial<Record<string, string[]>> = {
  winter: [SVG.SVG_SNOWFLAKE, SVG.SVG_SAPPHIRE],
  ruby: [SVG.SVG_RUBY, SVG.SVG_DIAMOND],
  emerald: [SVG.SVG_EMERALD, SVG.SVG_SHIELD],
  summer: [SVG.SVG_STAR, SVG.SVG_TROPHY],
  imperial: [SVG.SVG_CROWN, SVG.SVG_GOLD_COIN, SVG.SVG_IMPERIAL_EAGLE, SVG.SVG_STAR],
  autumn: [SVG.SVG_LEAF],
};

const DRIFT = {
  frame: { perArea: 18, minRadius: 4, maxRadius: 8, speed: 24 },
  glow: { perArea: 28, minRadius: 3, maxRadius: 6, speed: 36 },
};

export function CosmeticParticlesCanvas({
  style,
  containerType,
  className,
}: CosmeticParticlesProps) {
  const reduceMotion = useFacetReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeStyle = reduceMotion ? undefined : style;

  useEffect(() => {
    if (!activeStyle || !canvasRef.current) return;
    const shapes = SHAPES[activeStyle.toLowerCase()] ?? [SVG.SVG_STAR];
    return startDrift(canvasRef.current, shapes, DRIFT[containerType]);
  }, [activeStyle, containerType]);

  if (!activeStyle) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={cn("pointer-events-none absolute inset-0 -z-10 h-full w-full", className)}
    />
  );
}
