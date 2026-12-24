/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { useReducer } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { CountryCard } from "~/components/maps/core/country-card/CountryCard";
import { cardReducer, type CardState, type RelationsGroup } from "~/lib/maps/country-card-state";

type Answer = object | "failed" | undefined;
/** What each query answers; a missing one is still loading. */
let mockAnswers: Record<string, Answer> = {};
/** The queries that ran. */
const mockAsked = jest.fn();
const mockRefetch = jest.fn();

jest.mock("~/trpc/react", () => {
  const query = (name: string) => ({
    useQuery: (input: object, options?: { enabled?: boolean }) => {
      const enabled = options?.enabled !== false;
      if (enabled) mockAsked(name, input);
      const answer = enabled ? mockAnswers[name] : undefined;
      const isError = answer === "failed";
      return {
        data: isError ? undefined : answer,
        isPending: answer === undefined,
        isError,
        refetch: () => mockRefetch(name),
      };
    },
  });
  return {
    api: {
      countries: { getByIdBasic: query("country") },
      geoCore: { getNeighbors: query("borders") },
      geoSovereignty: { getCountrySovereignty: query("domains") },
      diplomaticPolicies: { getAlliances: query("alliances") },
      diplomaticEmbassies: { getEmbassies: query("embassies") },
    },
  };
});
jest.mock("~/hooks/useIsMobile", () => ({ useIsMobile: () => false }));
jest.mock("~/hooks/useUnifiedFlags", () => ({
  useFlag: () => ({ flagUrl: null, isLoading: false, isPlaceholder: true }),
}));
jest.mock("~/components/maps/core/country-card/CardFront", () => ({ CardFront: () => null }));

const MAPPED = new Set(["c-urcea", "c-burgundie", "c-lapody", "c-rhotia", "f-carnland"]);
const onVisit = jest.fn();

const onRelations = (group: RelationsGroup): CardState => ({
  view: {
    nation: {
      featureId: "f-urcea",
      countryId: "c-urcea",
      displayName: "Urcea",
      fillColor: "#123456",
      centroidLng: 1,
      centroidLat: 1,
    },
    page: "relations",
    group,
    allianceId: null,
    showsTerritory: true,
  },
  history: [],
});
function Card({ group }: { group: RelationsGroup }) {
  const [card, dispatch] = useReducer(cardReducer, onRelations(group));
  return (
    <CountryCard
      card={card}
      dispatch={dispatch}
      overlayLoad={{ loading: false, error: false, retry: () => {} }}
      mappedIds={MAPPED}
      onFlyTo={() => {}}
      onVisit={onVisit}
      onBack={() => {}}
      onClose={() => {}}
      onGeographyFilter={() => {}}
    />
  );
}
const open = (group: RelationsGroup = "borders") => render(<Card group={group} />);
const segment = (name: string) => screen.getByRole("radio", { name });
const rowOf = (name: RegExp) => screen.getByRole("button", { name });
const rowsOf = (list: string) =>
  within(screen.getByRole("list", { name: list }))
    .getAllByRole("button")
    .map((r) => r.textContent);
const isMarked = (el: HTMLElement) => el.querySelector("[data-slot=map-marker]") !== null;

const member = (name: string) => ({
  countryId: `c-${name.toLowerCase()}`,
  country: { id: `c-${name.toLowerCase()}`, name, flag: null },
});
const alliance = (name: string, visibility: string, ...members: string[]) => ({
  id: `a-${name}`,
  name,
  visibility,
  members: [member("Urcea"), ...members.map(member)],
});
const embassy = (country: string, role: "host" | "guest") => ({
  id: `e-${country}-${role}`,
  countryId: `c-${country.toLowerCase()}`,
  country,
  countryFlag: null,
  role,
  status: "active",
});

beforeEach(() => {
  jest.clearAllMocks();
  mockAnswers = {
    country: { flagUrl: null },
    borders: [
      {
        featureId: "f-burgundie",
        countryId: "c-burgundie",
        displayName: "Burgundie",
        flag: null,
        lengthKm: 1863,
      },
      {
        featureId: "f-carnland",
        countryId: null,
        displayName: "Carnland",
        flag: null,
        lengthKm: 1280,
      },
    ],
    domains: { sovereign: null, subjects: [] },
    alliances: [],
    embassies: [],
  };
});

describe("Relations page", () => {
  it("lists borders first, and one group at a time", () => {
    mockAnswers.embassies = [embassy("Lapody", "guest")];
    open();

    expect(segment("Borders")).toBeChecked();
    expect(rowsOf("Land borders")).toEqual(["Burgundie1,860 km", "Carnland1,280 km"]);
    expect(mockAsked).not.toHaveBeenCalledWith("embassies", expect.anything());

    fireEvent.click(segment("Embassies"));
    expect(rowsOf("Abroad")).toEqual(["Lapody"]);
    expect(screen.queryByText("Burgundie")).not.toBeInTheDocument();
  });

  it("visits Burgundie and stays on Relations", () => {
    open();
    fireEvent.click(rowOf(/^Burgundie/));

    expect(onVisit).toHaveBeenCalledWith({
      featureId: "f-burgundie",
      countryId: "c-burgundie",
      displayName: "Burgundie",
    });
    expect(segment("Borders")).toBeChecked();
  });

  it("marks and opens territory with no nation record", () => {
    open();
    const carnland = rowOf(/^Carnland/);
    expect(isMarked(carnland)).toBe(true);
    fireEvent.click(carnland);
    expect(onVisit).toHaveBeenCalledWith({
      featureId: "f-carnland",
      countryId: null,
      displayName: "Carnland",
    });
  });

  it("names the sovereign of a subject nation, whichever group is open", () => {
    mockAnswers.domains = {
      sovereign: {
        countryId: "c-burgundie",
        name: "Burgundie",
        flag: null,
        relationshipType: "real_union",
        autonomyLevel: 0.6,
      },
      subjects: [],
    };
    open();
    fireEvent.click(segment("Sovereign"));
    expect(rowsOf("Sovereign")).toEqual(["BurgundieReal union, broad autonomy"]);
  });

  it("lists an embassy partner that is not on this map, without a marker", () => {
    mockAnswers.embassies = [embassy("Lapody", "host"), embassy("Faraway", "host")];
    open("embassies");

    expect(rowsOf("Hosted here")).toEqual(["Lapody", "Faraway"]);
    expect(isMarked(rowOf(/^Lapody/))).toBe(true);
    expect(isMarked(rowOf(/^Faraway/))).toBe(false);
  });

  it("shows no private or secret alliance", () => {
    mockAnswers.alliances = [
      alliance("Hidden pact", "secret", "Rhotia"),
      alliance("Closed pact", "private", "Lapody"),
    ];
    open("alliances");
    expect(screen.getByText("No public alliances.")).toBeInTheDocument();
    expect(screen.queryByText(/pact|Rhotia|Lapody/)).not.toBeInTheDocument();
  });

  it("marks the members of the chosen alliance only, and all of them again when it is let go", () => {
    mockAnswers.alliances = [
      alliance("North pact", "public", "Burgundie"),
      alliance("South pact", "public", "Rhotia"),
    ];
    open("alliances");
    const marked = () => [/^Burgundie/, /^Rhotia/].map((name) => isMarked(rowOf(name)));
    const south = rowOf(/^South pact/);

    expect(marked()).toEqual([true, true]);
    expect(south).toHaveAccessibleName("South pact (show only its members on the map)");
    const hasMapIcon = () => south.querySelector("[data-slot=alliance-cue]") !== null;
    expect(hasMapIcon()).toBe(true);
    fireEvent.click(south);
    expect(hasMapIcon()).toBe(false);
    expect(south).toHaveAttribute("aria-pressed", "true");
    expect(marked()).toEqual([false, true]);
    fireEvent.click(south);
    expect(south).toHaveAttribute("aria-pressed", "false");
    expect(marked()).toEqual([true, true]);
  });

  it.each([
    ["borders", "No land borders.", "Couldn't load land borders."],
    ["domains", "No domains.", "Couldn't load domains."],
    ["alliances", "No public alliances.", "Couldn't load alliances."],
    ["embassies", "No embassies yet.", "Couldn't load embassies."],
  ] as const)(
    "says when %s is empty, and offers Try again when it failed",
    (group, empty, failed) => {
      mockAnswers[group] = group === "domains" ? { sovereign: null, subjects: [] } : [];
      const { unmount } = open(group);
      expect(screen.getByText(empty)).toBeInTheDocument();
      unmount();

      mockAnswers[group] = "failed";
      open(group);
      expect(screen.queryByText(empty)).not.toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent(failed);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(mockRefetch).toHaveBeenCalledWith(group);
    }
  );

  it("says nothing is empty while it loads", () => {
    mockAnswers.borders = undefined;
    open();
    expect(screen.getByRole("status", { name: "Loading land borders" })).toBeInTheDocument();
    expect(screen.queryByText("No land borders.")).not.toBeInTheDocument();
  });
});
