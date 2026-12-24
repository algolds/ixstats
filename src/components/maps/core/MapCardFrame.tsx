"use client";

import type { ReactNode, Ref, SyntheticEvent } from "react";
import { FacetMaterial } from "~/components/ui/facet";
import { useIsMobile } from "~/hooks/useIsMobile";
import { MAP_CARD_INSET, MAP_CARD_WIDTH } from "~/lib/maps/map-card-layout";
import { SnapBottomSheet, type SheetControls } from "./SnapBottomSheet";

interface MapCardFrameProps {
  /** Names the card for assistive technology. */
  label: string;
  onClose: () => void;
  /** On desktop these sit in a flex column of limited height: give the part that scrolls `min-h-0`. */
  children: ReactNode;
  /** Phone sheet only, like the rest. */
  controls?: Ref<SheetControls>;
  peekContent?: ReactNode;
  peekHeight?: number;
  initialSnap?: "peek" | "half" | "full";
}

const stopPropagation = (e: SyntheticEvent) => e.stopPropagation();

/** The floating card every map panel sits in; a snap sheet on phones. */
export function MapCardFrame({ label, children, ...sheet }: MapCardFrameProps) {
  const isMobile = useIsMobile();

  if (isMobile) {
    return (
      <SnapBottomSheet label={label} {...sheet}>
        {children}
      </SnapBottomSheet>
    );
  }

  return (
    <FacetMaterial
      layer="lens"
      role="complementary"
      aria-label={label}
      onMouseDown={stopPropagation}
      onPointerDown={stopPropagation}
      onTouchStart={stopPropagation}
      className="facet-lens-frosted ease-out-facet duration-slow absolute z-20 flex flex-col overflow-hidden transition-[translate] motion-safe:starting:translate-x-full"
      style={{
        top: MAP_CARD_INSET,
        right: MAP_CARD_INSET,
        width: MAP_CARD_WIDTH,
        maxHeight: `calc(100% - ${MAP_CARD_INSET * 2}px)`,
      }}
    >
      {children}
    </FacetMaterial>
  );
}
