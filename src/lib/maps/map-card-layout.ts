/** Where the floating country card sits on /maps, and the part of the map it leaves free. */

export const MAP_CARD_WIDTH = 368;
export const MAP_CARD_INSET = 14;
/** Height of the phone sheet at its lowest stop: its handle, the poster and the figures. */
export const MAP_CARD_PEEK = 248;
/** Moves a map control left of the card: its width and inset, plus 16. A literal so Tailwind sees it. */
export const CLEAR_OF_MAP_CARD = "sm:right-[398px]";

/** Space kept between a fitted shape and the edge of the free area. */
const FIT_MARGIN = 50;

/** Pixels from the map's centre to the centre of the area the card leaves free. */
export function freeAreaOffset(isPhone: boolean): [number, number] {
  return isPhone ? [0, -MAP_CARD_PEEK / 2] : [-(MAP_CARD_WIDTH + MAP_CARD_INSET) / 2, 0];
}

/** Padding that keeps a fitted shape inside that area. */
export function freeAreaPadding(isPhone: boolean) {
  return {
    top: FIT_MARGIN,
    right: FIT_MARGIN + (isPhone ? 0 : MAP_CARD_WIDTH + MAP_CARD_INSET),
    bottom: FIT_MARGIN + (isPhone ? MAP_CARD_PEEK : 0),
    left: FIT_MARGIN,
  };
}
