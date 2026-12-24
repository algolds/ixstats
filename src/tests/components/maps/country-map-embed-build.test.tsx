/** The country embed builds its map once, near the viewport, and puts late neighbours into the map it has. */
import { act, render } from "@testing-library/react";
import type { Feature, FeatureCollection } from "geojson";

const built: Array<{ remove: jest.Mock; load?: () => void }> = [];
const setData = jest.fn();

class FakeMap {
  remove = jest.fn();
  load?: () => void;
  constructor() {
    built.push(this);
  }
  on(event: string, cb: () => void) {
    if (event === "load") this.load = cb;
  }
  once() {}
  addSource() {}
  addLayer() {}
  getLayer() {}
  getSource() {
    return { setData };
  }
  getZoom() {
    return 5;
  }
  fitBounds() {}
  resize() {}
}

jest.mock("~/lib/maps/load-maplibre", () => ({ loadMaplibre: async () => ({ Map: FakeMap }) }));

let mockQuery: Record<string, unknown> = {};
jest.mock("~/hooks/useCountryMapEmbed", () => ({ useCountryMapEmbed: () => mockQuery }));

import { CountryMapEmbed } from "~/components/maps/widgets/CountryMapEmbed";

let scrollNear: () => void = () => {};

const country = (id: string): Feature => ({
  type: "Feature",
  properties: { _countryId: id },
  geometry: { type: "Point", coordinates: [0, 0] },
});
const world = (...ids: string[]): FeatureCollection => ({
  type: "FeatureCollection",
  features: ids.map(country),
});

beforeEach(() => {
  built.length = 0;
  setData.mockReset();
  global.IntersectionObserver = class {
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
      scrollNear = () => cb([{ isIntersecting: true }]);
    }
    observe() {}
    disconnect() {}
  } as never;
  global.ResizeObserver = class {
    observe() {}
    disconnect() {}
  } as never;
  mockQuery = {
    geometry: { type: "Polygon", coordinates: [] },
    hasGeometry: true,
    isLoading: false,
    centroid: null,
    bbox: null,
    displayName: null,
    featureId: null,
    fillColor: null,
    cities: [],
    capital: null,
    subdivisions: [],
    worldPolitical: undefined,
  };
});

it("builds no map until it is near the viewport", async () => {
  render(<CountryMapEmbed countryId="c1" />);
  await act(async () => {});
  expect(built).toHaveLength(0);

  await act(async () => scrollNear());
  expect(built).toHaveLength(1);
});

it("puts neighbours that arrive later into the same map, without the country itself", async () => {
  const { rerender } = render(<CountryMapEmbed countryId="c1" />);
  await act(async () => scrollNear());
  act(() => built[0]!.load?.());
  expect(setData).not.toHaveBeenCalled();

  mockQuery = { ...mockQuery, worldPolitical: world("c1", "c2") };
  rerender(<CountryMapEmbed countryId="c1" />);

  expect(built).toHaveLength(1);
  expect(built[0]!.remove).not.toHaveBeenCalled();
  const drawn = setData.mock.lastCall[0] as FeatureCollection;
  expect(drawn.features.map((f) => f.properties?._countryId)).toEqual(["c2"]);
});
