import { fireEvent, render, screen } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { SelectedCountry } from "~/components/maps/core/IxWorldMap";
import {
  WorldContextItems,
  type WorldContextActions,
} from "~/components/maps/editor/WorldContextItems";
import { quickAreaRing } from "~/components/maps/editor/building/building-types";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";

const caphiria = {
  featureId: "caphiria",
  countryId: "c_1",
  displayName: "Caphiria",
} as SelectedCountry;

function menu(
  where: { country?: SelectedCountry; onLand: boolean },
  powers: Partial<WorldContextActions>
) {
  const actions: WorldContextActions = {
    canEdit: false,
    canCoastline: false,
    canDeleteShape: false,
    onSelectNation: jest.fn(),
    onNationAction: jest.fn(),
    onSketch: jest.fn(),
    onQuickArea: jest.fn(),
    onGenerateHydrology: jest.fn(),
    onRecomputeDrainage: jest.fn(),
    ...powers,
  };
  render(
    <DropdownMenu open>
      <DropdownMenuTrigger>Map</DropdownMenuTrigger>
      <DropdownMenuContent>
        <WorldContextItems
          here={{
            map: {} as MapLibreMap,
            lng: 10,
            lat: 20,
            country: where.country ?? null,
            onLand: where.onLand,
          }}
          actions={actions}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const names = screen.queryAllByRole("menuitem").map((el) => el.textContent);
  return { actions, names };
}

describe("the world editor's right-click items", () => {
  it("offers only Select on a nation to someone without edit powers", () => {
    expect(menu({ country: caphiria, onLand: true }, {}).names).toEqual(["Select"]);
  });

  it("gives an editor the nation's actions and building on its land, but not a new border over it", () => {
    const { names, actions } = menu({ country: caphiria, onLand: true }, { canEdit: true });
    expect(names).toEqual([
      "Select",
      "Edit shape",
      "MyCountry link…",
      "Generate regions…",
      "Recolour…",
      "Draw river from here",
      "Add lake here",
      "Generate rivers here",
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Recolour…" }));
    expect(actions.onNationAction).toHaveBeenCalledWith(caphiria, "recolour");
  });

  it("starts a river at the click", () => {
    const { actions } = menu({ onLand: true }, { canEdit: true });
    fireEvent.click(screen.getByRole("menuitem", { name: "Draw river from here" }));
    expect(actions.onSketch).toHaveBeenCalledWith(
      expect.objectContaining({ tab: "water", kind: "line", waterKind: "river" }),
      [10, 20]
    );
  });

  it("gives an editor without the coastline power nothing to build in the sea", () => {
    expect(menu({ onLand: false }, { canEdit: true }).names).toEqual([]);
  });

  it("offers both continent routes in the sea with the coastline power", () => {
    const { names, actions } = menu({ onLand: false }, { canCoastline: true });
    expect(names).toEqual([
      "New continent here",
      "Draw a continent from here…",
      "Add island here",
      "Grow coastline from here",
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "New continent here" }));
    expect(actions.onQuickArea).toHaveBeenCalledWith([10, 20], "new-continent");
  });
});

describe("hydrology from the relief", () => {
  it("previews generated rivers at the click for an editor, and rebuilds drainage with the coastline power", () => {
    const { names, actions } = menu({ onLand: true }, { canEdit: true, canCoastline: true });
    expect(names).toContain("Recompute drainage");
    fireEvent.click(screen.getByRole("menuitem", { name: "Generate rivers here" }));
    expect(actions.onGenerateHydrology).toHaveBeenCalledWith([10, 20]);
  });

  it("keeps Recompute drainage from editors without the coastline power", () => {
    expect(menu({ onLand: true }, { canEdit: true }).names).not.toContain("Recompute drainage");
  });
});

describe("a ready-made area", () => {
  it("rings the click at the asked radius, wider in longitude away from the equator", () => {
    const earth = 6371;
    const deg = (750 / earth) * (180 / Math.PI);
    const atEquator = quickAreaRing([0, 0], 750, earth);
    expect(atEquator).toHaveLength(32);
    expect(atEquator[0]![0]).toBeCloseTo(deg);
    expect(atEquator[8]![1]).toBeCloseTo(deg);
    const north = quickAreaRing([0, 60], 750, earth);
    expect(north[0]![0]).toBeCloseTo(deg * 2);
    // a half-size planet doubles the angle
    expect(quickAreaRing([0, 0], 750, earth / 2)[0]![0]).toBeCloseTo(deg * 2);
    expect(Math.max(...quickAreaRing([0, 84], 750, earth).map(([, lat]) => lat))).toBe(85);
  });
});
