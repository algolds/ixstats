"use client";

import { useEffect, useRef, type Dispatch } from "react";
import {
  visiblePage,
  type CardAction,
  type CardState,
  type CardView,
} from "~/lib/maps/country-card-state";
import { MAP_CARD_PEEK } from "~/lib/maps/map-card-layout";
import { MapCardFrame } from "../MapCardFrame";
import type { SheetControls } from "../SnapBottomSheet";
import { CardFront, cardRowId } from "./CardFront";
import { CardPageHeader } from "./CardPageHeader";
import { CARD_PAGES, type CardPageProps } from "./pages";
import { ShortCard } from "./ShortCard";

/** What the card shows: another key is another nation or page. */
const viewKey = (view: CardView) => `${view.nation.featureId}:${visiblePage(view)}`;

/** Whether the viewer moved with the card or Escape. A nation clicked on the map leaves focus on the map. */
function movedInCard(before: CardState, after: CardState): boolean {
  if (!before.view || !after.view) return false;
  if (before.view.nation.featureId === after.view.nation.featureId) {
    return visiblePage(before.view) !== visiblePage(after.view);
  }
  return after.history.length > 0 || after.view === before.history.at(-1);
}

/** Starts what opens at its top, with focus on its heading, or back on the row that opened the page just left. */
function useCardArrival(card: CardState) {
  const root = useRef<HTMLDivElement>(null);
  const shown = useRef(card);
  useEffect(() => {
    const before = shown.current;
    shown.current = card;
    if (!before.view || !card.view || viewKey(before.view) === viewKey(card.view)) return;
    // The phone sheet scrolls the card's parent, which outlives the page
    const scroller = root.current?.parentElement;
    if (scroller) scroller.scrollTop = 0;
    if (!movedInCard(before, card)) return;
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
  onBack,
  onClose,
  onEditMap,
  onFlyTo,
  ...forPages
}: {
  card: CardState;
  dispatch: Dispatch<CardAction>;
  onBack: () => void;
  onClose: () => void;
  onEditMap?: () => void;
} & Omit<CardPageProps, "nation" | "view" | "dispatch">) {
  const root = useCardArrival(card);
  const sheet = useRef<SheetControls>(null);
  const showPlace = (lng: number, lat: number) => {
    sheet.current?.revealMap();
    onFlyTo(lng, lat);
  };
  const { view } = card;
  if (!view) return null;

  const { countryId, displayName } = view.nation;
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
        <div className="p-4 sm:min-h-0 sm:overflow-y-auto sm:overscroll-contain">
          <entry.Page
            nation={nation}
            view={view}
            dispatch={dispatch}
            onFlyTo={showPlace}
            {...forPages}
          />
        </div>
      </>
    );
  };

  return (
    <MapCardFrame
      controls={sheet}
      label={`${displayName} details`}
      onClose={onClose}
      peekHeight={MAP_CARD_PEEK}
    >
      {/* Keyed so nothing carries over from the last nation or page */}
      <div ref={root} key={viewKey(view)} className="flex min-h-0 flex-col">
        {content()}
      </div>
    </MapCardFrame>
  );
}
