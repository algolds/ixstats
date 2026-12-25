/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { CountryCard } from "~/components/maps/core/country-card/CountryCard";
import type { CardNation, CardPage, CardState } from "~/lib/maps/country-card-state";
import { unreachableText } from "~/lib/wiki-os/wiki-outage";

const URCEA = "c-urcea";
const SUMMARY = {
  totalGdp: 21_500_000_000_000,
  gdpPerCapita: 63_000,
  gdpGrowth: 0.024,
  economicTier: "VERY_STRONG" as string | null,
  continent: "Levantia",
  region: "Great Levantia" as string | null,
};
const RANKINGS = [
  { category: "GDP per Capita", global: { position: 3, total: 180 } },
  { category: "Debt to GDP", global: { position: 40, total: 121 } },
];
const PROFILE = {
  area: { areaKm2: 1200 },
  climate: {
    zones: [
      { type: "Temperate Oceanic (Do)", percentArea: 80 },
      { type: "x", code: "Cfb", name: "Oceanic", percentArea: 0, color: "#123456" },
    ],
    meanTemperature: 14 as number | null,
    annualRain: 1100 as number | null,
  },
  elevation: {
    zones: [{ name: "Coastal Lowlands", percentArea: 100, minElev: 0, maxElev: 99 }],
    meanElev: 45,
  },
  hydro: { riverCount: 4, lakeCount: 0 },
  derived: { coastlineKm: 1500, isIsland: false },
  neighbors: [{ name: "Burgundie" }],
  applied: { gdpModifier: 1, tradeModifier: 1.04, infraCostModifier: 1.063 } as object | null,
  crisisRisk: {
    hurricane: 0.1,
    earthquake: 0.2,
    drought: 0.05,
    flood: 0.7,
    wildfire: 0.3,
    pandemic: 0,
    famine: 0,
  },
};
const INTRO = {
  paragraphs: ["<p>Urcea is a country.</p>", "<p>It is large.</p>", "<p>A third.</p>"],
  wikiUrl: "/wiki/Urcea",
};
const OUTAGE = { message: unreachableText("iiwiki"), data: { code: "SERVICE_UNAVAILABLE" } };

/** What each query answers for Urcea: data, or `{ error }`. Missing, or any other nation, is still loading. */
let mockAnswers: Record<string, unknown> = {};
const mockAsked = jest.fn();
const mockRefetch = jest.fn();

jest.mock("~/trpc/react", () => {
  const query = (name: string) => ({
    useQuery: (input: { countryId?: string; id?: string }) => {
      mockAsked(name, input);
      const known = (input.countryId ?? input.id) === "c-urcea" && name in mockAnswers;
      const answer = known ? mockAnswers[name] : undefined;
      const error = answer && typeof answer === "object" && "error" in answer ? answer.error : null;
      return {
        data: error ? undefined : answer,
        error,
        isError: error !== null,
        isPending: !known,
        refetch: () => mockRefetch(name),
      };
    },
  });
  return {
    api: {
      countries: {
        getByIdBasic: query("country"),
        getMapSummary: query("summary"),
        getWikiRichIntro: query("intro"),
        getWikiSectionPreviews: query("sections"),
        getWikiPageImages: query("images"),
      },
      geoCore: { getCountryGeoProfile: query("profile") },
      mycountry: { getRankings: query("rankings") },
      resources: { getCountryResources: query("resources") },
      // The Land page reads the realm's drawn climate colours; none here
      realms: { map: { display: { useQuery: () => ({ data: undefined }) } } },
    },
  };
});
jest.mock("~/hooks/useIsMobile", () => ({ useIsMobile: () => false }));
jest.mock("~/hooks/useUnifiedFlags", () => ({
  useFlag: () => ({ flagUrl: null, isLoading: false, isPlaceholder: true }),
}));
jest.mock("~/components/maps/core/country-card/CardFront", () => ({ CardFront: () => null }));
jest.mock("~/components/wiki-os/reader/WikiLinkPreview", () => ({
  WikiHtmlContent: ({ html }: { html: string }) => (
    <div dangerouslySetInnerHTML={{ __html: html }} />
  ),
}));

const nation = (name: string, countryId: string): CardNation => ({
  featureId: `f-${name}`,
  countryId,
  displayName: name,
  fillColor: "#123456",
  centroidLng: 1,
  centroidLat: 1,
});
const cardOn = (page: CardPage, of = nation("Urcea", URCEA)): CardState => ({
  view: { nation: of, page, group: "borders", allianceId: null, showsTerritory: true },
  history: [],
});
const onGeographyFilter = jest.fn();
const card = (state: CardState) => (
  <CountryCard
    card={state}
    dispatch={() => {}}
    overlayLoad={{ loading: false, error: false, retry: () => {} }}
    onFlyTo={() => {}}
    onVisit={() => {}}
    onBack={() => {}}
    onClose={() => {}}
    onGeographyFilter={onGeographyFilter}
  />
);
const open = (page: CardPage) => render(card(cardOn(page)));
/** The value beside a label. */
const fact = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling;

beforeEach(() => {
  jest.clearAllMocks();
  mockAnswers = {
    country: { flagUrl: null },
    summary: SUMMARY,
    rankings: RANKINGS,
    profile: PROFILE,
    resources: [
      {
        id: "r1",
        name: "Northern Wheat",
        resourceType: "agricultural",
        quantity: 0.8,
        quality: 0.4,
      },
      { id: "r2", name: "Cape Fishery", resourceType: "fishery", quantity: 0.5, quality: 0.5 },
    ],
    intro: INTRO,
    sections: [
      { level: 2, line: "History", anchor: "History", preview: "Urcea was founded." },
      { level: 3, line: "Antiquity", anchor: "Antiquity" },
    ],
    images: [{ title: "File:Old_Town.jpg", url: "/full.jpg", thumbUrl: "/thumb.jpg" }],
  };
});

describe("Article", () => {
  it("shows the lead, and opens sections and the article in WikiOS", () => {
    open("article");

    expect(screen.getByText("Urcea is a country.")).toBeInTheDocument();
    expect(screen.getByText("It is large.")).toBeInTheDocument();
    expect(screen.queryByText("A third.")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /History/ })).toHaveAttribute(
      "href",
      "/wiki/Urcea#History"
    );
    expect(screen.queryByText("Antiquity")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Read the article" })).toHaveAttribute(
      "href",
      "/wiki/Urcea"
    );
  });

  it("asks for the nation itself, so its own wiki is read", () => {
    open("article");

    for (const name of ["intro", "sections", "images"]) {
      expect(mockAsked).toHaveBeenCalledWith(name, { countryName: "Urcea", countryId: URCEA });
    }
  });

  it("opens a picture in the lightbox", () => {
    open("article");
    fireEvent.click(screen.getByRole("button", { name: "Old Town.jpg" }));

    expect(screen.getByRole("dialog", { name: "Old Town.jpg" })).toBeInTheDocument();
  });

  it("shows the rest of an article that has no lead", () => {
    mockAnswers.intro = { paragraphs: [], wikiUrl: "/wiki/Urcea" };
    open("article");

    expect(screen.queryByText(/No wiki article/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Read the article" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Old Town.jpg" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /History/ })).toBeInTheDocument();
  });

  it("has no Pictures or Sections part for an article with neither", () => {
    Object.assign(mockAnswers, { sections: [], images: [] });
    open("article");

    expect(screen.getByRole("link", { name: "Read the article" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Pictures" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Sections" })).not.toBeInTheDocument();
    expect(screen.getByRole("complementary")).toHaveTextContent(/Read the article$/);
  });

  it("says when there is no article", () => {
    Object.assign(mockAnswers, { intro: null, sections: null, images: null });
    open("article");

    expect(screen.getByText("No wiki article for this nation yet.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Read the article" })).not.toBeInTheDocument();
  });

  it("says when the wiki can't be reached", () => {
    for (const name of ["intro", "sections", "images"]) mockAnswers[name] = { error: OUTAGE };
    open("article");

    expect(screen.getByText(unreachableText("iiwiki"))).toBeInTheDocument();
    expect(screen.queryByText(/No wiki article/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    for (const name of ["intro", "sections", "images"]) {
      expect(mockRefetch).toHaveBeenCalledWith(name);
    }
  });

  it("keeps another failure's details to itself", () => {
    mockAnswers.intro = {
      error: { message: "SELECT failed", data: { code: "INTERNAL_SERVER_ERROR" } },
    };
    open("article");

    expect(screen.getByText("Couldn't load the article.")).toBeInTheDocument();
    expect(screen.queryByText("SELECT failed")).not.toBeInTheDocument();
  });

  it("says so when only the sections or pictures fail", () => {
    Object.assign(mockAnswers, { sections: { error: OUTAGE }, images: { error: OUTAGE } });
    open("article");

    expect(screen.getByText("Urcea is a country.")).toBeInTheDocument();
    expect(screen.getByText("Couldn't load the sections.")).toBeInTheDocument();
    expect(screen.getByText("Couldn't load the pictures.")).toBeInTheDocument();
  });
});

describe("Economy", () => {
  it("lists the figures and rankings, and Not set for a missing tier", () => {
    mockAnswers.summary = { ...SUMMARY, economicTier: null };
    open("economy");

    expect(fact("GDP")).toHaveTextContent("$21.5T");
    const [figure, rank] = screen.getAllByText("GDP per person", { selector: "dt" });
    expect(figure!.nextElementSibling).toHaveTextContent("$63.0K");
    expect(rank!.nextElementSibling).toHaveTextContent("#3 of 180");
    expect(fact("Growth")).toHaveTextContent("+2.4%");
    expect(fact("Economic tier")).toHaveTextContent("Not set");
    expect(screen.queryByText(/per capita/i)).not.toBeInTheDocument();
    expect(fact("Debt to GDP")).toHaveTextContent("#40 of 121");
  });

  it("says when the nation isn't ranked", () => {
    mockAnswers.rankings = [];
    open("economy");

    expect(screen.getByText("No world rankings yet.")).toBeInTheDocument();
  });

  it("keeps the figures when the rankings fail", () => {
    mockAnswers.rankings = { error: { message: "no" } };
    open("economy");

    expect(fact("Economic tier")).toHaveTextContent("Very strong");
    expect(screen.getByText("Couldn't load the world rankings.")).toBeInTheDocument();
  });

  it("asks for nothing the other pages show", () => {
    open("economy");

    const asked = new Set(mockAsked.mock.calls.map(([name]) => name));
    expect(asked).toEqual(new Set(["country", "summary", "rankings"]));
  });
});

describe("Land", () => {
  it("shows the stored modifiers", () => {
    open("land");

    expect(fact("GDP")).toHaveTextContent("×1.00");
    expect(fact("Trade")).toHaveTextContent("×1.04");
    expect(fact("Infrastructure cost")).toHaveTextContent("×1.06");
  });

  it("says Not set when no modifiers are stored", () => {
    mockAnswers.profile = { ...PROFILE, applied: null };
    open("land");

    for (const label of ["GDP", "Trade", "Infrastructure cost"]) {
      expect(fact(label)).toHaveTextContent("Not set");
    }
  });

  it("says Coastline, not Island, for a nation with neighbours", () => {
    open("land");

    expect(fact("Coastline")).toHaveTextContent("1,500 km");
    expect(screen.queryByText(/island/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Burgundie")).not.toBeInTheDocument();
  });

  it("names an island's coastline and a landlocked nation", () => {
    mockAnswers.profile = { ...PROFILE, derived: { coastlineKm: 300, isIsland: true } };
    const { unmount } = open("land");
    expect(fact("Island coastline")).toHaveTextContent("300 km");
    unmount();

    mockAnswers.profile = { ...PROFILE, derived: { coastlineKm: 0, isIsland: false } };
    open("land");
    expect(fact("Coastline")).toHaveTextContent("None, landlocked");
  });

  it("filters the map from the continent and region chips", () => {
    open("land");
    fireEvent.click(screen.getByRole("button", { name: "Great Levantia" }));
    expect(onGeographyFilter).toHaveBeenCalledWith({ type: "region", value: "Great Levantia" });

    fireEvent.click(screen.getByRole("button", { name: "Levantia" }));
    expect(onGeographyFilter).toHaveBeenLastCalledWith({ type: "continent", value: "Levantia" });
  });

  it("has no chip for an unknown region", () => {
    mockAnswers.summary = { ...SUMMARY, region: "Unknown" };
    open("land");

    expect(fact("Region")).toHaveTextContent("Not set");
    expect(screen.queryByRole("button", { name: "Unknown" })).not.toBeInTheDocument();
  });

  it("lists climate, elevation, water, resources and risks", () => {
    open("land");

    expect(screen.getByText("Temperate Oceanic (Do)").closest("li")).toHaveTextContent("80%");
    expect(screen.getByText("Cfb: Oceanic").closest("li")).toHaveTextContent("<0.1%");
    expect(screen.getByText("Coastal Lowlands").closest("li")).toHaveTextContent("0 to 99 m");
    expect(fact("Rivers")).toHaveTextContent("4");
    expect(fact("Flood")).toHaveTextContent("High");
    expect(fact("Wildfire")).toHaveTextContent("Medium");
    expect(fact("Earthquake")).toHaveTextContent("Low");
    // Only farmland has a graded quality
    const wheat = within(screen.getByText("Northern Wheat").closest("li")!);
    expect(wheat.getByRole("meter", { name: "Quality" })).toHaveAttribute("aria-valuenow", "0.4");
    const fishery = within(screen.getByText("Cape Fishery").closest("li")!);
    expect(fishery.getByRole("meter", { name: "Quantity" })).toBeInTheDocument();
    expect(fishery.queryByRole("meter", { name: "Quality" })).not.toBeInTheDocument();
  });

  it("reads the climate map's mean temperature and rain as estimates", () => {
    open("land");

    expect(fact("Mean temperature")).toHaveTextContent("about 14 °C");
    expect(fact("Rain a year")).toHaveTextContent("about 1,100 mm");
  });

  it("leaves both rows out where the realm has no climate map", () => {
    mockAnswers.profile = {
      ...PROFILE,
      climate: { ...PROFILE.climate, meanTemperature: null, annualRain: null },
    };
    open("land");

    expect(screen.queryByText("Mean temperature")).not.toBeInTheDocument();
    expect(screen.queryByText("Rain a year")).not.toBeInTheDocument();
    expect(screen.getByText("Temperate Oceanic (Do)")).toBeInTheDocument();
    expect(fact("Flood")).toHaveTextContent("High");
  });

  it("says Not set for the risks that follow climate, where no climate zone is drawn", () => {
    mockAnswers.profile = {
      ...PROFILE,
      climate: { ...PROFILE.climate, zones: [] },
      crisisRisk: { ...PROFILE.crisisRisk, hurricane: 0.7, famine: 0.7 },
    };
    open("land");

    const risks = within(screen.getByRole("heading", { name: "Risks" }).closest("section")!);
    expect(risks.getAllByRole("definition").map((dd) => dd.textContent)).toEqual([
      "Low",
      "Not set",
      "Not set",
    ]);
    // Terrain alone decides it
    expect(fact("Earthquake")).toHaveTextContent("Low");
  });

  it("says Not set for those risks where the drawn zones are the realm's own inventions", () => {
    mockAnswers.profile = {
      ...PROFILE,
      climate: {
        ...PROFILE.climate,
        zones: [{ type: "Glass Waste (Gw)", code: "Gw", name: "Glass Waste", percentArea: 100 }],
      },
      crisisRisk: { ...PROFILE.crisisRisk, hurricane: 0.7, famine: 0.7 },
    };
    open("land");

    expect(fact("Earthquake")).toHaveTextContent("Low");
    const risks = within(screen.getByRole("heading", { name: "Risks" }).closest("section")!);
    expect(risks.getAllByRole("definition").map((dd) => dd.textContent)).toEqual([
      "Low",
      "Not set",
      "Not set",
    ]);
  });

  it("says under 10 mm, not about 0 mm, for the driest countries", () => {
    mockAnswers.profile = { ...PROFILE, climate: { ...PROFILE.climate, annualRain: 0 } };
    open("land");

    expect(fact("Rain a year")).toHaveTextContent("under 10 mm");
    expect(fact("Rain a year")).not.toHaveTextContent("about");
  });

  it("shows its own error, and Economy still works", () => {
    mockAnswers.profile = { error: { message: "Country has no usable map outline." } };
    const { rerender } = open("land");

    expect(screen.getByText("Couldn't load the land details.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mockRefetch).toHaveBeenCalledWith("profile");

    rerender(card(cardOn("economy")));
    expect(fact("GDP")).toHaveTextContent("$21.5T");
  });
});

it.each(["article", "economy", "land"] as const)(
  "never shows the last nation's facts under a new name on %s",
  (page) => {
    const { rerender } = open(page);
    const region = screen.getByRole("complementary", { name: "Urcea details" });
    expect(region).toHaveTextContent(/Urcea is a country|\$21\.5T|1,500 km/);

    rerender(card(cardOn(page, nation("Burgundie", "c-burgundie"))));
    const next = screen.getByRole("complementary", { name: "Burgundie details" });
    expect(next).not.toHaveTextContent(/Urcea|\$|#3|1,500 km|Levantia|Wheat/);
    expect(within(next).getAllByRole("status").length).toBeGreaterThan(0);
  }
);
