/** Navigation state of the /maps country card: which nation and page are open, and the way back. */

export type CardPage = "front" | "article" | "economy" | "state" | "relations" | "land";
export type RelationsGroup = "borders" | "domains" | "alliances" | "embassies";

export interface CardNation {
  featureId: string;
  countryId: string | null;
  displayName: string;
  fillColor: string;
  centroidLng: number;
  centroidLat: number;
}

export interface CardView {
  nation: CardNation;
  page: CardPage;
  group: RelationsGroup;
  allianceId: string | null;
  /** False once the viewer changes a territory layer, on every nation after it too, until State is opened again. */
  showsTerritory: boolean;
}

export interface CardState {
  view: CardView | null;
  history: CardView[];
}

export type CardAction =
  /** Map click, search or address: keeps page and group, starts a new history. */
  | { type: "select"; nation: CardNation }
  /** Chosen inside the card: keeps page and group, adds a step back. */
  | { type: "visit"; nation: CardNation }
  | { type: "openPage"; page: CardPage }
  | { type: "setGroup"; group: RelationsGroup }
  | { type: "pickAlliance"; allianceId: string | null }
  | { type: "takeLayers" }
  | { type: "back" }
  | { type: "close" };

export const EMPTY_CARD: CardState = { view: null, history: [] };

/** Territory with no nation record has no pages, only the front. */
export function visiblePage(view: CardView): CardPage {
  return view.nation.countryId === null ? "front" : view.page;
}

/** The nation whose provinces and cities the map should show for the card. */
export function territoryCountryId(view: CardView | null): string | null {
  return view && view.showsTerritory && visiblePage(view) === "state"
    ? view.nation.countryId
    : null;
}

const sameDetails = (a: CardNation, b: CardNation) =>
  a.countryId === b.countryId &&
  a.displayName === b.displayName &&
  a.fillColor === b.fillColor &&
  a.centroidLng === b.centroidLng &&
  a.centroidLat === b.centroidLat;

/** The open nation again, with newer details: every step that shows it takes them. */
function refresh(state: CardState, view: CardView, nation: CardNation): CardState {
  if (sameDetails(view.nation, nation)) return state;
  const update = (step: CardView) =>
    step.nation.featureId === nation.featureId ? { ...step, nation } : step;
  return { view: update(view), history: state.history.map(update) };
}

function goTo(state: CardState, nation: CardNation, remember: boolean): CardState {
  const { view } = state;
  if (view?.nation.featureId === nation.featureId) return refresh(state, view, nation);
  return {
    view: {
      nation,
      page: view?.page ?? "front",
      group: view?.group ?? "borders",
      allianceId: null,
      showsTerritory: view?.showsTerritory ?? true,
    },
    history: remember && view ? [...state.history, view] : [],
  };
}

function goBack(state: CardState, view: CardView): CardState {
  const previous = state.history.at(-1);
  if (previous) return { view: previous, history: state.history.slice(0, -1) };
  if (visiblePage(view) === "front") return EMPTY_CARD;
  return { ...state, view: { ...view, page: "front" } };
}

export function cardReducer(state: CardState, action: CardAction): CardState {
  if (action.type === "select" || action.type === "visit") {
    return goTo(state, action.nation, action.type === "visit");
  }
  const { view, history } = state;
  if (!view) return state;
  switch (action.type) {
    case "openPage":
      return {
        view: { ...view, page: action.page, showsTerritory: true },
        history: [...history, view],
      };
    case "setGroup":
      return { history, view: { ...view, group: action.group, allianceId: null } };
    case "pickAlliance":
      return { history, view: { ...view, allianceId: action.allianceId } };
    case "takeLayers":
      return { history, view: { ...view, showsTerritory: false } };
    case "back":
      return goBack(state, view);
    case "close":
      return EMPTY_CARD;
  }
}
