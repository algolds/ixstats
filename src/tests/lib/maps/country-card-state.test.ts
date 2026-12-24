import {
  cardReducer,
  EMPTY_CARD,
  territoryCountryId,
  visiblePage,
  type CardAction,
  type CardNation,
  type CardPage,
  type CardState,
  type RelationsGroup,
} from "~/lib/maps/country-card-state";

const nation = (displayName: string, countryId: string | null): CardNation => ({
  featureId: `f-${displayName}`,
  countryId,
  displayName,
  fillColor: "#888888",
  centroidLng: 0,
  centroidLat: 0,
});
const urcea = nation("Urcea", "c-urc");
const burgundie = nation("Burgundie", "c-bur");
const lapody = nation("Lapody", "c-lap");
const carnland = nation("Carnland", null);

const select = (n: CardNation): CardAction => ({ type: "select", nation: n });
const visit = (n: CardNation): CardAction => ({ type: "visit", nation: n });
const openPage = (page: CardPage): CardAction => ({ type: "openPage", page });
const setGroup = (group: RelationsGroup): CardAction => ({ type: "setGroup", group });
const pickAlliance = (allianceId: string): CardAction => ({ type: "pickAlliance", allianceId });
const takeLayers: CardAction = { type: "takeLayers" };
const back: CardAction = { type: "back" };
const close: CardAction = { type: "close" };

const run = (state: CardState, ...actions: CardAction[]) => actions.reduce(cardReducer, state);
const at = ({ view }: CardState) =>
  view && [view.nation.displayName, visiblePage(view), view.group];

describe("cardReducer", () => {
  it("walks three nations on Relations and back", () => {
    let s = run(
      EMPTY_CARD,
      select(urcea),
      openPage("relations"),
      setGroup("domains"),
      visit(burgundie),
      visit(lapody)
    );
    expect(at(s)).toEqual(["Lapody", "relations", "domains"]);
    s = run(s, back);
    expect(at(s)).toEqual(["Burgundie", "relations", "domains"]);
    s = run(s, back);
    expect(at(s)).toEqual(["Urcea", "relations", "domains"]);
    s = run(s, back);
    expect(at(s)).toEqual(["Urcea", "front", "borders"]);
    expect(run(s, back)).toEqual(EMPTY_CARD);
  });

  it("keeps the page but drops history when another nation is selected on the map", () => {
    const s = run(
      EMPTY_CARD,
      select(urcea),
      openPage("relations"),
      setGroup("alliances"),
      pickAlliance("a-1"),
      visit(burgundie),
      select(lapody)
    );
    expect(at(s)).toEqual(["Lapody", "relations", "alliances"]);
    expect(s.view?.allianceId).toBeNull();
    expect(s.history).toEqual([]);
    const front = run(s, back);
    expect(at(front)).toEqual(["Lapody", "front", "alliances"]);
    expect(run(front, back)).toEqual(EMPTY_CARD);
  });

  it("returns the same state when the open nation is selected again", () => {
    const s = run(EMPTY_CARD, select(urcea), openPage("economy"));
    expect(cardReducer(s, select({ ...urcea }))).toBe(s);
    expect(cardReducer(s, visit({ ...urcea }))).toBe(s);
  });

  it("replaces the same nation in place once its id or centre is known", () => {
    const early = { ...urcea, countryId: null };
    const known = { ...urcea, centroidLng: 12, centroidLat: 34 };
    const s = run(EMPTY_CARD, select(early), openPage("relations"), select(known));
    expect(s.view?.nation).toEqual(known);
    expect(at(s)).toEqual(["Urcea", "relations", "borders"]);
    expect(s.history).toHaveLength(1);
    expect(run(s, back).view?.nation).toEqual(known);
  });

  it("shows the front for territory with no nation record, and the page again after it", () => {
    const relations = run(EMPTY_CARD, select(urcea), openPage("relations"));
    const short = run(relations, visit(carnland));
    expect(at(short)).toEqual(["Carnland", "front", "borders"]);
    expect(at(run(short, back))).toEqual(["Urcea", "relations", "borders"]);
    expect(at(run(short, visit(burgundie)))).toEqual(["Burgundie", "relations", "borders"]);
  });

  it("closes from the short card when there is no history", () => {
    const s = run(EMPTY_CARD, select(urcea), openPage("relations"), select(carnland));
    expect(run(s, back)).toEqual(EMPTY_CARD);
  });

  it("offers territory layers on State until the viewer takes them", () => {
    let s = run(EMPTY_CARD, select(urcea));
    expect(territoryCountryId(s.view)).toBeNull();
    s = run(s, openPage("state"));
    expect(territoryCountryId(s.view)).toBe("c-urc");
    s = run(s, takeLayers);
    expect(territoryCountryId(s.view)).toBeNull();
    s = run(s, back, openPage("state"));
    expect(territoryCountryId(s.view)).toBe("c-urc");
    s = run(s, select(burgundie));
    expect(territoryCountryId(s.view)).toBe("c-bur");
  });

  it("leaves the viewer's layers alone on the next nation too, until State is opened again", () => {
    const taken = run(EMPTY_CARD, select(urcea), openPage("state"), takeLayers);
    for (const move of [select(burgundie), visit(burgundie)]) {
      const moved = run(taken, move);
      expect(at(moved)).toEqual(["Burgundie", "state", "borders"]);
      expect(territoryCountryId(moved.view)).toBeNull();
      expect(territoryCountryId(run(moved, openPage("state")).view)).toBe("c-bur");
    }
  });

  it("picks an alliance without a step back, and drops it when the group changes", () => {
    const open = run(EMPTY_CARD, select(urcea), openPage("relations"), setGroup("alliances"));
    const picked = run(open, pickAlliance("a-1"));
    expect(picked.view?.allianceId).toBe("a-1");
    expect(picked.history).toBe(open.history);
    expect(run(picked, setGroup("borders")).view?.allianceId).toBeNull();
  });

  it("closes, and ignores other actions with no card open", () => {
    expect(run(EMPTY_CARD, select(urcea), openPage("land"), close)).toEqual(EMPTY_CARD);
    expect(territoryCountryId(null)).toBeNull();
    for (const action of [openPage("state"), setGroup("domains"), takeLayers, back, close]) {
      expect(run(EMPTY_CARD, action)).toEqual(EMPTY_CARD);
    }
  });
});
