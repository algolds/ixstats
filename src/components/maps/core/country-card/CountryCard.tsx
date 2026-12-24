"use client";

import { useEffect, useRef, type Dispatch } from "react";
import { visiblePage, type CardAction, type CardState } from "~/lib/maps/country-card-state";
import { MAP_CARD_PEEK } from "~/lib/maps/map-card-layout";
import type { NeighborTarget } from "../IxWorldMap";
import { MapCardFrame } from "../MapCardFrame";
import { CardFront, cardRowId } from "./CardFront";
import { CardPageHeader } from "./CardPageHeader";
import { CARD_PAGES } from "./pages";
import { ShortCard } from "./ShortCard";

/** Whether the viewer moved with the card or Escape. A nation clicked on the map leaves focus on the map. */
function movedInCard(before: CardState, after: CardState): boolean {
  if (!before.view || !after.view) return false;
  if (before.view.nation.featureId === after.view.nation.featureId) {
    return visiblePage(before.view) !== visiblePage(after.view);
  }
  return after.history.length > 0 || after.view === before.history.at(-1);
}

/** Moves focus to the heading of what opened, or back to the row that opened the page just left. */
function useCardFocus(card: CardState) {
  const root = useRef<HTMLDivElement>(null);
  const shown = useRef(card);
  useEffect(() => {
    const before = shown.current;
    shown.current = card;
    if (!before.view || !card.view || !movedInCard(before, card)) return;
    const row =
      visiblePage(card.view) === "front"
        ? document.getElementById(cardRowId(visiblePage(before.view)))
        : null;
    (row ?? root.current?.querySelector("h2"))?.focus();
  }, [card]);
  return root;
}

/** The map's country card: a nation's front page or one of its pages, or the short card for unrecorded territory. */
export function CountryCard({
  card,
  dispatch,
  onVisit,
  onBack,
  onClose,
  onEditMap,
}: {
  card: CardState;
  dispatch: Dispatch<CardAction>;
  onVisit: (target: NeighborTarget) => void;
  onBack: () => void;
  onClose: () => void;
  onEditMap?: () => void;
}) {
  const root = useCardFocus(card);
  const { view } = card;
  if (!view) return null;

  const { countryId, displayName, featureId } = view.nation;
  const page = visiblePage(view);
  const entry = CARD_PAGES[page];
  const backFromFront = card.history.length > 0 ? onBack : undefined;

  const content = () => {
    if (countryId === null) {
      return <ShortCard nation={view.nation} onBack={backFromFront} onClose={onClose} />;
    }
    const nation = { ...view.nation, countryId };
    if (!entry) {
      return (
        <CardFront
          nation={nation}
          dispatch={dispatch}
          onBack={backFromFront}
          onClose={onClose}
          onEditMap={onEditMap}
        />
      );
    }
    return (
      <>
        <CardPageHeader
          title={entry.title}
          country={{ id: countryId, name: displayName }}
          onBack={onBack}
          onClose={onClose}
        />
        <div className="min-h-0 overflow-y-auto overscroll-contain p-4">
          <entry.Page nation={nation} view={view} dispatch={dispatch} onVisit={onVisit} />
        </div>
      </>
    );
  };

  return (
    <MapCardFrame label={`${displayName} details`} onClose={onClose} peekHeight={MAP_CARD_PEEK}>
      {/* Keyed so nothing carries over from the last nation or page */}
      <div ref={root} key={`${featureId}:${page}`} className="flex min-h-0 flex-col">
        {content()}
      </div>
    </MapCardFrame>
  );
}
