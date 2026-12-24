/** @jest-environment jsdom */
import "@testing-library/jest-dom";
import { useReducer } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { Feature } from "geojson";
import { CountryCard } from "~/components/maps/core/country-card/CountryCard";
import type { MapOverlayFeatures } from "~/components/maps/core/IxWorldMap";
import { cardReducer, type CardState } from "~/lib/maps/country-card-state";

const SUMMARY = {
  governmentType: "FEDERAL_REPUBLIC" as string | null,
  leader: "Caelian Agricola" as string | null,
  capitalCity: "Urceopolis" as string | null,
};
let mockSummary: { data?: typeof SUMMARY; isPending: boolean; isError: boolean };
const mockRefetchSummary = jest.fn();

jest.mock("~/trpc/react", () => ({
  api: {
    countries: {
      getMapSummary: { useQuery: () => ({ ...mockSummary, refetch: mockRefetchSummary }) },
      getByIdBasic: { useQuery: () => ({ data: { flagUrl: null } }) },
    },
  },
}));
let mockIsMobile = false;
jest.mock("~/hooks/useIsMobile", () => ({ useIsMobile: () => mockIsMobile }));
jest.mock("~/hooks/useUnifiedFlags", () => ({
  useFlag: () => ({ flagUrl: null, isLoading: false, isPlaceholder: true }),
}));
jest.mock("~/components/maps/core/country-card/CardFront", () => ({ CardFront: () => null }));

const point = (name: string, lng: number, properties: object = {}): Feature => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [lng, 40] },
  properties: { id: name, name, countryId: "c-urcea", ...properties },
});
const triangle = (name: string): Feature => ({
  ...point(name, 0),
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [10, 0],
        [20, 0],
        [20, 10],
        [10, 0],
      ],
    ],
  },
});
const features = (cities: Feature[], provinces: Feature[]): MapOverlayFeatures => {
  const collection = (all: Feature[]) => ({ type: "FeatureCollection" as const, features: all });
  return {
    cities: collection(cities),
    subdivisions: collection(provinces),
    pois: collection([]),
  };
};
const CITIES = [
  point("Cana", 12, { population: 1_250_000 }),
  point("Urceopolis", 11, { population: 900_000, isCapital: true }),
  point("Hollow", 13),
];

const onFlyTo = jest.fn();
const retry = jest.fn();
const LOADED = { loading: false, error: false, retry };
const ON_STATE: CardState = {
  view: {
    nation: {
      featureId: "f-urcea",
      countryId: "c-urcea",
      displayName: "Urcea",
      fillColor: "#123456",
      centroidLng: 1,
      centroidLat: 1,
    },
    page: "state",
    group: "borders",
    allianceId: null,
    showsTerritory: true,
  },
  history: [],
};

function Card({
  overlayFeatures,
  load,
}: {
  overlayFeatures?: MapOverlayFeatures;
  load: typeof LOADED;
}) {
  const [card, dispatch] = useReducer(cardReducer, ON_STATE);
  return (
    <CountryCard
      card={card}
      dispatch={dispatch}
      overlayFeatures={overlayFeatures}
      overlayLoad={load}
      onFlyTo={onFlyTo}
      onVisit={() => {}}
      onBack={() => {}}
      onClose={() => {}}
      onGeographyFilter={() => {}}
    />
  );
}
const open = (overlayFeatures?: MapOverlayFeatures, load = LOADED) =>
  render(<Card overlayFeatures={overlayFeatures} load={load} />);
/** The value beside a label. */
const fact = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling;
const rows = (list: string) =>
  within(screen.getByRole("list", { name: list }))
    .getAllByRole("button")
    .map((row) => row.textContent);

beforeEach(() => {
  jest.clearAllMocks();
  mockIsMobile = false;
  mockSummary = { data: SUMMARY, isPending: false, isError: false };
});

describe("State page", () => {
  it("names the government, leader and capital", () => {
    open(features(CITIES, []));

    expect(fact("Government")).toHaveTextContent("Federal republic");
    expect(fact("Leader")).toHaveTextContent("Caelian Agricola");
    expect(fact("Capital")).toHaveTextContent("Urceopolis");
  });

  it("says Not set for what the nation hasn't filled in", () => {
    mockSummary.data = { governmentType: null, leader: null, capitalCity: null };
    open(features([], []));

    for (const label of ["Government", "Leader", "Capital"]) {
      expect(fact(label)).toHaveTextContent("Not set");
    }
  });

  it("takes a capital the nation hasn't named from the map, once the map has loaded", () => {
    mockSummary.data = { ...SUMMARY, capitalCity: null };
    const { unmount } = open(undefined, { ...LOADED, loading: true });
    expect(fact("Capital")).not.toHaveTextContent("Not set");
    unmount();

    open(features(CITIES, []));
    expect(fact("Capital")).toHaveTextContent("Urceopolis");
  });

  it("flies to a capital on the map, and shows one that isn't as text", () => {
    const { unmount } = open(features(CITIES, []));
    fireEvent.click(within(fact("Capital") as HTMLElement).getByRole("button"));
    expect(onFlyTo).toHaveBeenCalledWith(11, 40);
    unmount();

    mockSummary.data = { ...SUMMARY, capitalCity: "Atlantis" };
    open(features(CITIES, []));
    expect(fact("Capital")).toHaveTextContent("Atlantis");
    expect(within(fact("Capital") as HTMLElement).queryByRole("button")).not.toBeInTheDocument();
  });

  it("lists cities with their population, capital first", () => {
    open(features(CITIES, []));

    expect(rows("Main cities")).toEqual(["UrceopolisCapital900K", "Cana1.3M", "Hollow"]);
  });

  it("labels the capital the nation names, not another the map marks", () => {
    mockSummary.data = { ...SUMMARY, capitalCity: "cana" };
    const { unmount } = open(features(CITIES, []));
    expect(fact("Capital")).toHaveTextContent("Cana");
    expect(rows("Main cities")).toEqual(["CanaCapital1.3M", "Urceopolis900K", "Hollow"]);
    unmount();

    mockSummary.data = { ...SUMMARY, capitalCity: "Atlantis" };
    open(features(CITIES, []));
    expect(rows("Main cities")).toEqual(["Cana1.3M", "Urceopolis900K", "Hollow"]);
  });

  it("keeps the nation's own name capitalised in its government", () => {
    mockSummary.data = { ...SUMMARY, governmentType: "Imperium of Urcea" };
    open(features([], []));
    expect(fact("Government")).toHaveTextContent("Imperium of Urcea");
  });

  it("flies to a chosen province or city and stays on State", () => {
    open(features(CITIES, [triangle("Harren")]));

    fireEvent.click(screen.getByRole("button", { name: /^Cana/ }));
    expect(onFlyTo).toHaveBeenLastCalledWith(12, 40);
    fireEvent.click(screen.getByRole("button", { name: "Harren" }));
    expect(onFlyTo).toHaveBeenLastCalledWith(15, 5);
    expect(screen.getByRole("heading", { name: "State" })).toBeInTheDocument();
  });

  it("lowers a full phone sheet to half when a place is chosen, and leaves a lower one", () => {
    mockIsMobile = true;
    open(features(CITIES, []));
    const handle = () => screen.getByRole("button", { name: /^(Show more|Collapse) details$/ });
    const choose = () => fireEvent.click(screen.getByRole("button", { name: /^Cana/ }));
    const isExpanded = () => handle().getAttribute("aria-expanded");

    choose();
    expect(isExpanded()).toBe("false");
    fireEvent.click(handle());
    fireEvent.click(handle());
    expect(handle()).toHaveAccessibleName("Collapse details");

    choose();
    expect(handle()).toHaveAccessibleName("Show more details");
    expect(isExpanded()).toBe("true");
    choose();
    expect(isExpanded()).toBe("true");
  });

  it("shows six of a long list, then all of it", () => {
    const provinces = Array.from({ length: 14 }, (_, i) => triangle(`Province ${10 + i}`));
    open(features([], provinces));
    expect(rows("Provinces")).toHaveLength(6);

    fireEvent.click(screen.getByRole("button", { name: "Show all 14" }));
    expect(rows("Provinces")).toHaveLength(14);

    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(rows("Provinces")).toHaveLength(6);
  });

  it("offers no Show all for six", () => {
    open(
      features(
        [],
        Array.from({ length: 6 }, (_, i) => triangle(`Province ${i}`))
      )
    );
    expect(screen.queryByRole("button", { name: /^Show all/ })).not.toBeInTheDocument();
  });

  it("says when a nation has nothing on the map", () => {
    open(features([], []));

    expect(screen.getByText("No provinces on the map yet.")).toBeInTheDocument();
    expect(screen.getByText("No cities on the map yet.")).toBeInTheDocument();
  });

  it("doesn't call a nation empty while the map's features load", () => {
    open(features([], []), { ...LOADED, loading: true });

    expect(
      screen.getByRole("status", { name: "Loading the provinces and cities" })
    ).toBeInTheDocument();
    expect(screen.queryByText("No provinces on the map yet.")).not.toBeInTheDocument();
  });

  it("offers another try when they fail to load, and keeps the facts", () => {
    open(features([], []), { ...LOADED, error: true });

    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load the provinces and cities.");
    expect(fact("Leader")).toHaveTextContent("Caelian Agricola");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("offers another try when the facts fail to load, and keeps the lists", () => {
    mockSummary = { data: undefined, isPending: false, isError: true };
    open(features(CITIES, []));

    expect(rows("Main cities")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mockRefetchSummary).toHaveBeenCalledTimes(1);
  });
});
