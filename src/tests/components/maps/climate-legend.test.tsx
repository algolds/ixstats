/** @jest-environment jsdom */
/** The climate legend shows each zone in the colour the realm's map draws it in (map legend and Land page). */
import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { MapControls } from "~/components/maps/core/MapControls";
import { LandPage } from "~/components/maps/core/country-card/LandPage";
import { LayersSection } from "~/components/maps/editor/outline/LayersSection";
import type { MapEditorOverlayReturnState } from "~/components/maps/editor/hooks/useMapEditorOverlayState";
import { TERRAIN_LAYER_ID } from "~/lib/maps/raster-tiles";
import { ClimateLegendRows } from "~/components/maps/core/ClimateLegend";
import { climateZoneColor } from "~/lib/maps/climate-zones";
import { drawnClimateColors } from "~/lib/worldgen/measure-world";
import { CLIMATE_COLORS, CLIMATE_TYPES } from "~/lib/worldgen/climate-system";
import { stubResizeObserver } from "~/tests/helpers/resize-observer";

let mockDisplay: { climateKey: null; climateColors: Record<string, string> } | undefined;
let mockTerrain = false;
jest.mock("~/components/maps/core/hooks/useRealmMapDisplay", () => ({
  useRealmMapDisplay: () => mockDisplay,
  useRealmRelief: () => ({
    available: false,
    shown: false,
    terrain: mockTerrain,
    toggle: jest.fn(),
  }),
}));
jest.mock("~/trpc/react", () => {
  const answer = (data: unknown) => ({
    useQuery: () => ({ data, isPending: data === undefined, isError: false }),
  });
  const profile = {
    area: { areaKm2: 10 },
    climate: { zones: [{ type: "Subtropical Dry Summer (Cs)", percentArea: 100 }] },
    elevation: { zones: [], meanElev: 0 },
    hydro: { riverCount: 0, lakeCount: 0 },
    derived: { coastlineKm: 0, isIsland: false },
    applied: null,
    crisisRisk: {
      hurricane: 0,
      earthquake: 0,
      drought: 0,
      flood: 0,
      wildfire: 0,
      pandemic: 0,
      famine: 0,
    },
  };
  return {
    api: {
      countries: { getMapSummary: answer({}) },
      geoCore: { getCountryGeoProfile: answer(profile) },
      resources: { getCountryResources: answer([]) },
    },
  };
});

const rows = (fill: string, count: number) =>
  Array.from({ length: count }, () => ({ properties: { fill } }));

const swatch = (label: string) => screen.getByText(label).previousElementSibling as HTMLElement;

describe("drawnClimateColors", () => {
  it("names each drawn fill's zone, taking the fill a zone is drawn in most", () => {
    const drawn = drawnClimateColors([
      ...rows("#649500", 1),
      ...rows("#659700", 3),
      ...rows("#9ea7b0", 2),
      { properties: null },
    ]);
    expect(drawn).toEqual({ Cs: "#659700", Ft: "#9ea7b0" });
  });

  it("gives a generated map, drawn in the preset colours, the preset colours", () => {
    const drawn = drawnClimateColors(
      CLIMATE_TYPES.map((code) => ({ properties: { code, fill: CLIMATE_COLORS[code] } }))
    );
    expect(drawn).toEqual(CLIMATE_COLORS);
  });
});

describe("climateZoneColor", () => {
  it("is the drawn colour, else the preset one", () => {
    expect(climateZoneColor("Cs", { Cs: "#659700" })).toBe("#659700");
    expect(climateZoneColor("Fi", { Cs: "#659700" })).toBe(CLIMATE_COLORS.Fi);
    expect(climateZoneColor("Cs", undefined)).toBe(CLIMATE_COLORS.Cs);
  });
});

describe("ClimateLegendRows", () => {
  it("swatches a realm without a key in the colours its map draws", () => {
    render(<ClimateLegendRows climateColors={{ Cs: "#659700" }} />);
    expect(swatch("Cs: Subtropical Dry Summer")).toHaveStyle({ backgroundColor: "#659700" });
    expect(swatch("Fi: Ice Cap")).toHaveStyle({ backgroundColor: CLIMATE_COLORS.Fi });
  });

  it("keeps a realm's own key", () => {
    render(
      <ClimateLegendRows
        climateKey={{ system: "Own", zones: [{ code: "Zz", name: "Odd", color: "#123456" }] }}
        climateColors={{ Cs: "#659700" }}
      />
    );
    expect(swatch("Zz: Odd")).toHaveStyle({ backgroundColor: "#123456" });
    expect(screen.queryByText(/Subtropical/)).not.toBeInTheDocument();
  });
});

stubResizeObserver();

beforeEach(() => {
  mockDisplay = { climateKey: null, climateColors: { Cs: "#659700" } };
  mockTerrain = false;
});

describe("the Land page", () => {
  it("colours a climate zone as the realm's map does", () => {
    const { container } = render(
      <LandPage {...({ nation: { countryId: "c1" } } as ComponentProps<typeof LandPage>)} />
    );
    const drawn = [...container.querySelectorAll<HTMLElement>("[style]")].filter(
      (el) => el.style.backgroundColor === "rgb(101, 151, 0)"
    );
    expect(drawn.length).toBeGreaterThan(0);
  });
});

describe("the map's layer panel", () => {
  const open = (base: string | null) => {
    render(
      <MapControls
        visibleLayers={new Set(["climate"])}
        onToggleLayer={jest.fn()}
        climateColors={{ Cs: "#659700" }}
        raster={{
          realmId: "r1",
          layers: [],
          selection: { base, overlays: [] },
          onBaseChange: jest.fn(),
          onToggleOverlay: jest.fn(),
        }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Layers" }));
  };

  it("shows the legend with climate on", () => {
    open(null);
    expect(swatch("Cs: Subtropical Dry Summer")).toHaveStyle({ backgroundColor: "#659700" });
  });

  it("has no legend over the Terrain base map, which draws no climate", () => {
    open(TERRAIN_LAYER_ID);
    expect(screen.queryByText("Cs: Subtropical Dry Summer")).not.toBeInTheDocument();
  });
});

describe("the editor's Layers section", () => {
  const show = (on: string[]) =>
    render(
      <LayersSection
        state={
          {
            layerStates: {},
            setLayerStates: jest.fn(),
            editorVisibleLayers: new Set(on),
            toggleEditorLayer: jest.fn(),
            editor: { guides: [], setGuides: jest.fn() },
          } as unknown as MapEditorOverlayReturnState
        }
      />
    );
  const legend = () => screen.queryByText("Cs: Subtropical Dry Summer");

  it("shows the legend by the Climate zones row while the zones are on", () => {
    show(["climate"]);
    expect(swatch("Cs: Subtropical Dry Summer")).toHaveStyle({ backgroundColor: "#659700" });
  });

  it("has no legend with the zones off, over Terrain, or before the realm is known", () => {
    const off = show([]);
    expect(legend()).not.toBeInTheDocument();
    off.unmount();
    mockTerrain = true;
    const terrain = show(["climate"]);
    expect(legend()).not.toBeInTheDocument();
    terrain.unmount();
    mockTerrain = false;
    mockDisplay = undefined;
    show(["climate"]);
    expect(legend()).not.toBeInTheDocument();
  });
});
