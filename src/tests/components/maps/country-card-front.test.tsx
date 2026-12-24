/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { useReducer, type Dispatch } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Page as PageIcon } from "iconoir-react";
import { CountryCard } from "~/components/maps/core/country-card/CountryCard";
import { MapRealmProvider } from "~/components/maps/core/MapRealmContext";
import { PageState } from "~/components/maps/core/country-card/PageState";
import { CARD_PAGES } from "~/components/maps/core/country-card/pages";
import {
  cardReducer,
  EMPTY_CARD,
  type CardAction,
  type CardNation,
} from "~/lib/maps/country-card-state";

const COUNTRY = {
  slug: "urcea",
  flagUrl: "/flags/urcea.svg" as string | null,
  realm: { slug: "ixnay", name: "Ixnay", emblemUrl: null, thumbnail: null },
  ownerHandle: "ada",
  region: "Great Levantia",
  continent: "Levantia",
  currentPopulation: 341_000_000,
  currentTotalGdp: 21_500_000_000_000,
};
const SUMMARY = {
  claimed: true,
  gdpPerCapita: 63_000,
  governmentType: "FEDERAL_REPUBLIC",
  landArea: 1200,
};
const RINGS = {
  economicVitality: 90,
  populationWellbeing: 90,
  diplomaticStanding: 90,
  governmentalEfficiency: 90,
};
const SOVEREIGNTY = {
  sovereign: null as { name: string } | null,
  subjects: [{ countryId: "a" }, { countryId: "b" }],
};
const INTRO = {
  paragraphs: ["<p><b>Urcea</b> is a country in Levantia. It is large.</p>"],
  wikiUrl: "/wiki/Urcea",
};

/** What each query answers; a missing entry is still loading. */
let mockData: Record<string, unknown> = {};
const mockOpenCountryActions = jest.fn();

jest.mock("~/trpc/react", () => {
  const query = (name: string) => ({
    useQuery: (_input: object, options?: { enabled?: boolean }) => {
      const loaded = options?.enabled !== false && name in mockData;
      return { data: loaded ? mockData[name] : undefined, isPending: !loaded };
    },
  });
  return {
    api: {
      countries: {
        getByIdBasic: query("country"),
        getActivityRingsData: query("rings"),
        getMapSummary: query("summary"),
        getWikiRichIntro: query("intro"),
      },
      geoSovereignty: { getCountrySovereignty: query("sovereignty") },
      users: { getProfile: query("profile") },
    },
  };
});
jest.mock("~/context/auth-context", () => ({ useUser: () => ({ user: { id: "u1" } }) }));
jest.mock("~/hooks/useNotify", () => ({ useNotify: () => ({}) }));
jest.mock("~/hooks/useIsMobile", () => ({ useIsMobile: () => false }));
/** What looking a flag up by name finds. */
const NO_FLAG = { flagUrl: "/images/flags/placeholder.svg", isLoading: false, isPlaceholder: true };
let mockLookup = NO_FLAG;
const mockUseFlag = jest.fn();
jest.mock("~/hooks/useUnifiedFlags", () => ({
  useFlag: (name?: string, realm?: string) => {
    if (name) mockUseFlag(name, realm);
    return name ? mockLookup : { flagUrl: null, isLoading: false, isPlaceholder: true };
  },
}));
jest.mock("~/components/shared/country-actions/CountryActionsProvider", () => ({
  useOpenCountryActions: () => mockOpenCountryActions,
}));
jest.mock("~/components/shared/country-hero/CountryHeroCard", () => ({
  HeroDetailModal: ({ modal }: { modal: string }) => <div role="dialog" aria-label={modal} />,
}));

const nation = (name: string, countryId: string | null): CardNation => ({
  featureId: `f-${name}`,
  countryId,
  displayName: name,
  fillColor: "#123456",
  centroidLng: -40.5,
  centroidLat: 30.25,
});
const URCEA = nation("Urcea", "c-urcea");
const BURGUNDIE = nation("Burgundie", "c-burgundie");
const CARNLAND = nation("Carnland", null);

let dispatch: Dispatch<CardAction>;
const onEditMap = jest.fn();

function Harness({ open }: { open: CardNation }) {
  const [card, send] = useReducer(
    cardReducer,
    cardReducer(EMPTY_CARD, { type: "select", nation: open })
  );
  dispatch = send;
  return (
    <MapRealmProvider value="eurth">
      <button type="button">Map</button>
      <CountryCard
        card={card}
        dispatch={send}
        overlayLoad={{ loading: false, error: false, retry: () => {} }}
        onFlyTo={() => {}}
        onVisit={() => {}}
        onBack={() => send({ type: "back" })}
        onClose={() => send({ type: "close" })}
        onEditMap={onEditMap}
        onGeographyFilter={() => {}}
      />
    </MapRealmProvider>
  );
}
const open = (which: CardNation) => render(<Harness open={which} />);
const heading = (name: string) => screen.getByRole("heading", { level: 2, name });

beforeEach(() => {
  jest.clearAllMocks();
  mockLookup = NO_FLAG;
  mockData = {
    country: COUNTRY,
    summary: SUMMARY,
    rings: RINGS,
    sovereignty: SOVEREIGNTY,
    intro: INTRO,
    profile: { countryId: "c-other" },
  };
  for (const [page, title] of [
    ["article", "Article"],
    ["economy", "Economy"],
    ["state", "State"],
    ["relations", "Relations"],
    ["land", "Land"],
  ] as const) {
    CARD_PAGES[page] = {
      title,
      icon: PageIcon,
      Page: ({ nation: n }) => (
        <p>
          {n.displayName} {page}
        </p>
      ),
    };
  }
});
afterEach(() => {
  for (const page of Object.keys(CARD_PAGES)) delete CARD_PAGES[page as keyof typeof CARD_PAGES];
});

describe("the front page", () => {
  it("shows the name, region, Standing, Population and GDP", () => {
    open(URCEA);

    expect(heading("Urcea")).toBeInTheDocument();
    expect(screen.getByText("Great Levantia")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ixnay" })).toHaveAttribute("href", "/r/ixnay");
    expect(screen.getByText("@ada")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Standing/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Population/ })).toHaveTextContent("341M");
    expect(screen.getByRole("button", { name: /^GDP/ })).toHaveTextContent("$21.5T");
    expect(screen.getByTitle("Standing breakdown")).toBeInTheDocument();
    expect(screen.queryByText("Vitality")).not.toBeInTheDocument();
    expect(screen.queryByText("Unclaimed")).not.toBeInTheDocument();
  });

  it("names the continent when the region is unknown", () => {
    mockData.country = { ...COUNTRY, region: "Unknown" };
    open(URCEA);

    expect(screen.getByText("Levantia")).toBeInTheDocument();
    expect(screen.queryByText("Unknown")).not.toBeInTheDocument();
  });

  it("opens a figure's detail window", () => {
    open(URCEA);
    fireEvent.click(screen.getByRole("button", { name: /^Population/ }));

    expect(screen.getByRole("dialog", { name: "population" })).toBeInTheDocument();
  });

  it("summarises each page", () => {
    open(URCEA);

    expect(screen.getByText("Urcea is a country in Levantia. It is large.")).toBeInTheDocument();
    expect(screen.getByText("$63.0K per person")).toBeInTheDocument();
    expect(screen.getByText("Federal republic")).toBeInTheDocument();
    expect(screen.getByText("2 domains")).toBeInTheDocument();
    expect(screen.getByText(/^1,200 km²/)).toBeInTheDocument();
  });

  it("keeps the nation's own name capitalised in its government", () => {
    mockData.summary = { ...SUMMARY, governmentType: "Imperium of Urcea" };
    open(URCEA);

    expect(screen.getByText("Imperium of Urcea")).toBeInTheDocument();
  });

  it("doesn't cut the article's lead at an abbreviation", () => {
    mockData.intro = {
      ...INTRO,
      paragraphs: ["<p>St. George, officially the Isle, is small.</p>"],
    };
    open(URCEA);

    expect(screen.getByText("St. George, officially the Isle, is small.")).toBeInTheDocument();
  });

  it("names the sovereign of a subject nation", () => {
    mockData.sovereignty = { sovereign: { name: "Burgundie" }, subjects: [] };
    open(URCEA);

    expect(screen.getByText("Under Burgundie")).toBeInTheDocument();
  });

  it("keeps a row whose summary has no data", () => {
    mockData.summary = { ...SUMMARY, governmentType: null };
    open(URCEA);

    expect(screen.getByRole("button", { name: "State" })).toBeInTheDocument();
  });

  it("lists only pages that exist", () => {
    delete CARD_PAGES.land;
    open(URCEA);

    expect(screen.getByRole("button", { name: /^Relations/ })).toBeInTheDocument();
    expect(screen.queryByText("Land")).not.toBeInTheDocument();
  });

  it("shows the name and no made-up figures while loading", () => {
    mockData = {};
    open(URCEA);

    expect(heading("Urcea")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.queryByText("N/A")).not.toBeInTheDocument();
  });

  it("links to the profile", () => {
    open(URCEA);

    expect(screen.getByRole("link", { name: "Open profile" })).toHaveAttribute(
      "href",
      "/countries/urcea"
    );
  });

  it("opens the country actions sheet for another nation", () => {
    open(URCEA);
    fireEvent.click(screen.getByRole("button", { name: "Country actions" }));

    expect(mockOpenCountryActions).toHaveBeenCalledWith({ id: "c-urcea", name: "Urcea" });
    expect(screen.queryByRole("button", { name: "Edit map" })).not.toBeInTheDocument();
  });

  it("offers Edit map instead of Country actions on the viewer's own nation", () => {
    mockData.profile = { countryId: "c-urcea" };
    open(URCEA);
    fireEvent.click(screen.getByRole("button", { name: "Edit map" }));

    expect(onEditMap).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Country actions" })).not.toBeInTheDocument();
  });

  it("shows an Unclaimed badge when no player holds the nation", () => {
    mockData.summary = { ...SUMMARY, claimed: false };
    open(URCEA);

    expect(screen.getByText("Unclaimed")).toBeInTheDocument();
  });

  describe("the flag", () => {
    const FOUND = { flagUrl: "/flags/found.svg", isLoading: false, isPlaceholder: false };
    const flags = (container: HTMLElement) =>
      [...container.querySelectorAll('img[src*="/flags/"]')].map((img) => img.getAttribute("src"));

    it("is the record's own, with no lookup by name", () => {
      mockLookup = FOUND;
      const { container } = open(URCEA);

      expect(new Set(flags(container))).toEqual(new Set(["/flags/urcea.svg"]));
      expect(mockUseFlag).not.toHaveBeenCalled();
    });

    it.each([null, ""])(
      "is found by name in the map's realm when the record has %j, on the front and on a page",
      (flagUrl) => {
        mockData.country = { ...COUNTRY, flagUrl };
        mockLookup = FOUND;
        const { container } = open(URCEA);

        expect(new Set(flags(container))).toEqual(new Set(["/flags/found.svg"]));
        expect(mockUseFlag).toHaveBeenLastCalledWith("Urcea", "eurth");

        fireEvent.click(screen.getByRole("button", { name: /^Economy/ }));
        expect(flags(container)).toEqual(["/flags/found.svg"]);
      }
    );

    it("gives way to a plain header when the lookup finds none either", () => {
      mockData.country = { ...COUNTRY, flagUrl: null };
      const { container } = open(URCEA);

      expect(heading("Urcea")).toBeInTheDocument();
      expect(flags(container)).toEqual([]);
      expect(container.querySelector("[data-poster-backdrop]")).toBeNull();
      expect(screen.queryByText("UR")).not.toBeInTheDocument();
    });

    it("holds its place while it is looked up", () => {
      mockData.country = { ...COUNTRY, flagUrl: null };
      mockLookup = { ...NO_FLAG, isLoading: true };
      const { container } = open(URCEA);

      expect(container.querySelector("[data-poster-backdrop]")).toHaveAttribute(
        "data-slot",
        "skeleton"
      );
    });
  });
});

it("shows the short card for territory with no nation record", () => {
  open(CARNLAND);

  expect(heading("Carnland")).toBeInTheDocument();
  expect(screen.getByText("30.25° N, 40.50° W")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Read the article" })).toHaveAttribute(
    "href",
    "/wiki/Urcea"
  );
  expect(screen.queryByText("Standing")).not.toBeInTheDocument();
  expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Open profile" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
});

it("leaves the article out of the short card when the wiki has none", () => {
  mockData.intro = null;
  open(CARNLAND);

  expect(screen.queryByRole("link", { name: "Read the article" })).not.toBeInTheDocument();
});

describe("moving around", () => {
  it("moves focus to a page's heading, and back to its row", () => {
    open(URCEA);
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Economy/ }));

    expect(screen.getByText("Urcea economy")).toBeInTheDocument();
    expect(heading("Economy")).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: /^Economy/ })).toHaveFocus();
  });

  it("moves focus to the heading of a nation chosen in the card, and back", () => {
    open(URCEA);
    act(() => dispatch({ type: "openPage", page: "relations" }));
    act(() => dispatch({ type: "visit", nation: CARNLAND }));
    expect(heading("Carnland")).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByText("Urcea relations")).toBeInTheDocument();
    expect(heading("Relations")).toHaveFocus();
  });

  it("leaves focus on the map when a nation is chosen there", () => {
    open(URCEA);
    act(() => dispatch({ type: "openPage", page: "economy" }));
    screen.getByRole("button", { name: "Map" }).focus();
    act(() => dispatch({ type: "select", nation: BURGUNDIE }));

    expect(screen.getByText("Burgundie economy")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Map" })).toHaveFocus();
  });

  it("keeps Close out of the rows' scroll area, and a page's header at the top of the phone sheet", () => {
    open(URCEA);
    const rows = screen.getByRole("list").closest('[class*="overflow-y-auto"]');
    expect(rows).not.toBeNull();
    expect(rows).not.toContainElement(screen.getByRole("button", { name: "Close details" }));
    expect(rows).not.toContainElement(heading("Urcea"));

    fireEvent.click(screen.getByRole("button", { name: /^Land/ }));
    expect(heading("Land").closest("header")).toHaveClass("max-sm:sticky");
  });

  it("starts what it opens at the top, but keeps its place within a page", () => {
    open(URCEA);
    // The phone sheet scrolls the card's parent
    const scroller = screen.getByRole("complementary");
    scroller.scrollTop = 200;
    act(() => dispatch({ type: "openPage", page: "relations" }));
    expect(scroller.scrollTop).toBe(0);

    scroller.scrollTop = 200;
    act(() => dispatch({ type: "setGroup", group: "domains" }));
    expect(scroller.scrollTop).toBe(200);
  });

  it("closes", () => {
    open(URCEA);
    fireEvent.click(screen.getByRole("button", { name: "Close details" }));

    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  });
});

describe("PageState", () => {
  const onRetry = jest.fn();
  const show = (state: { loading: boolean; error: boolean }) =>
    render(
      <PageState {...state} subject="relations" onRetry={onRetry}>
        <p>Borders</p>
      </PageState>
    );

  it("says what failed and retries", () => {
    show({ loading: false, error: true });
    expect(screen.getByText("Couldn't load relations.")).toBeInTheDocument();
    expect(screen.queryByText("Borders")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("holds the page back while it loads", () => {
    show({ loading: true, error: false });

    expect(screen.getByRole("status", { name: "Loading relations" })).toBeInTheDocument();
    expect(screen.queryByText("Borders")).not.toBeInTheDocument();
  });

  it("shows the page once loaded", () => {
    show({ loading: false, error: false });

    expect(screen.getByText("Borders")).toBeInTheDocument();
  });
});
