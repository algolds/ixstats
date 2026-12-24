/** The open Relations group on the map: its highlight layers, and the one camera move it makes. */
import { renderHook } from "@testing-library/react";
import type { Feature } from "geojson";
import type { FillLayerSpecification, Map as MapLibreMap } from "maplibre-gl";
import standardStyle from "~/lib/map-styles/standard.json";
import {
  useRelationHighlights,
  type RelationHighlight,
} from "~/components/maps/core/hooks/useRelationHighlights";
import { useRelationFit } from "~/components/maps/core/hooks/useRelationFit";
import type { CardView } from "~/lib/maps/country-card-state";
import { freeAreaPadding } from "~/lib/maps/map-card-layout";

let mockIsMobile = false;
jest.mock("~/hooks/useIsMobile", () => ({ useIsMobile: () => mockIsMobile }));

let mockIsFlat = true;
jest.mock("~/lib/maps/flat-map-adapter", () => ({ isFlatMap: () => mockIsFlat }));

type Layer = Pick<FillLayerSpecification, "id"> & {
  type: string;
  filter?: unknown;
  paint?: unknown;
};
type Listener = (event: { originalEvent?: object }) => void;

function fakeMap() {
  const initial: Layer[] = standardStyle.layers;
  let stack = [...initial];
  const listeners = new Map<string, Set<Listener>>();
  const put = (layer: Layer, before?: string) => {
    const at = before === undefined ? -1 : stack.findIndex(({ id }) => id === before);
    stack.splice(at < 0 ? stack.length : at, 0, layer);
  };
  const fire = (type: string, event = {}) => listeners.get(type)?.forEach((fn) => fn(event));
  const map = {
    on: (type: string, fn: Listener) =>
      listeners.set(type, (listeners.get(type) ?? new Set()).add(fn)),
    off: (type: string, fn: Listener) => listeners.get(type)?.delete(fn),
    getContainer: () => ({ clientWidth: 1440, clientHeight: 900 }),
    getSource: () => ({}),
    getLayer: (id: string) => stack.find((layer) => layer.id === id),
    getLayersOrder: () => stack.map(({ id }) => id),
    addLayer: put,
    removeLayer: (id: string) => (stack = stack.filter((layer) => layer.id !== id)),
    moveLayer: (id: string, before?: string) => {
      const layer = stack.find((l) => l.id === id)!;
      stack = stack.filter((l) => l !== layer);
      put(layer, before);
    },
  } as unknown as MapLibreMap;
  return {
    map,
    fire,
    layers: () => stack,
    relation: () => stack.filter(({ id }) => id.startsWith("relation-")),
    reload: () => {
      stack = [...initial];
      fire("style.load");
    },
  };
}

describe("useRelationHighlights", () => {
  const BORDERS = { countryIds: ["c-bur"], featureIds: ["f-carn"], color: "#1d6fe0" };
  const show = (map: MapLibreMap) =>
    renderHook(
      ({ highlight }: { highlight: RelationHighlight | null }) =>
        useRelationHighlights({ map, isLoaded: true, highlight }),
      { initialProps: { highlight: BORDERS as RelationHighlight | null } }
    );

  const expectInPlace = ({ layers, relation }: ReturnType<typeof fakeMap>) => {
    expect(relation()).toHaveLength(2);
    const place = (id: string) => layers().findIndex((l) => l.id === id);
    for (const { id } of relation()) {
      expect(place(id)).toBeGreaterThan(place("fill-political"));
      expect(place(id)).toBeLessThan(place("selected-country-outline"));
      for (const [at, layer] of layers().entries()) {
        if (layer.type === "symbol" || layer.id.startsWith("overlay-")) {
          expect(at).toBeGreaterThan(place(id));
        }
      }
    }
  };

  it("lies under the overlays, names and selected outline, also after a style reload", () => {
    const fake = fakeMap();
    show(fake.map);
    expectInPlace(fake);
    fake.reload();
    expectInPlace(fake);
  });

  it("covers the group's nations and unrecorded territory, in the group's colour", () => {
    const fake = fakeMap();
    show(fake.map);
    for (const layer of fake.relation()) {
      expect(JSON.stringify(layer.filter)).toContain('["c-bur"]');
      expect(JSON.stringify(layer.filter)).toContain('["f-carn"]');
      expect(JSON.stringify(layer.paint)).toContain("#1d6fe0");
    }
  });

  it("goes when the group does, and stays gone after a style reload", () => {
    const fake = fakeMap();
    const { rerender } = show(fake.map);
    rerender({ highlight: null });
    expect(fake.relation()).toEqual([]);
    fake.reload();
    expect(fake.relation()).toEqual([]);
  });
});

describe("useRelationFit", () => {
  const territory = (name: string, lng: number, lat: number): Feature => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [lng, lat] },
    properties: { _id: `f-${name}`, _countryId: `c-${name}`, _centroidLng: lng, _centroidLat: lat },
  });
  const political = [
    territory("urc", 10, 10),
    territory("bur", 30, 20),
    territory("oya", 175, 0),
    territory("met", -170, 10),
  ];
  const at = (name: string, more: Partial<CardView> = {}): CardView => ({
    nation: {
      featureId: `f-${name}`,
      countryId: `c-${name}`,
      displayName: name,
      fillColor: "",
      centroidLng: 0,
      centroidLat: 0,
    },
    page: "relations",
    group: "borders",
    allianceId: null,
    showsTerritory: true,
    ...more,
  });
  const found = (...names: string[]) => ({
    loading: false,
    targets: { countryIds: names.map((n) => `c-${n}`), featureIds: [] },
  });
  const LOADING = { ...found(), loading: true };
  interface Props {
    view: CardView | null;
    relations: ReturnType<typeof found>;
    paused?: boolean;
  }
  const follow = (first: Props) => {
    const fitBounds = jest.fn();
    const flyTo = jest.fn();
    const fake = fakeMap();
    const mapRef = { current: { flyTo, fitBounds, getMap: () => fake.map } };
    const { rerender } = renderHook(
      ({ paused = false, ...props }: Props) =>
        useRelationFit({ ...props, paused, map: fake.map, mapRef, political }),
      { initialProps: first }
    );
    return { fitBounds, flyTo, rerender, fire: fake.fire };
  };

  beforeEach(() => {
    mockIsMobile = false;
    mockIsFlat = true;
  });

  it("fits once, when the rows arrive", () => {
    const { fitBounds, rerender } = follow({ view: at("urc"), relations: LOADING });
    expect(fitBounds).not.toHaveBeenCalled();
    rerender({ view: at("urc"), relations: found("bur") });
    expect(fitBounds).toHaveBeenCalledWith(
      [
        [10, 10],
        [30, 20],
      ],
      freeAreaPadding(false),
      6
    );
    // A refetch, or a chosen alliance
    rerender({ view: at("urc", { allianceId: "a" }), relations: found("bur", "met") });
    expect(fitBounds).toHaveBeenCalledTimes(1);
  });

  it("fits again for another group or nation, the short way across 180°", () => {
    const { fitBounds, rerender } = follow({ view: at("urc"), relations: found("bur") });
    rerender({ view: at("urc", { group: "embassies" }), relations: found("bur") });
    expect(fitBounds).toHaveBeenCalledTimes(2);
    rerender({ view: at("oya"), relations: found("met") });
    expect(fitBounds).toHaveBeenLastCalledWith(
      [
        [175, 0],
        [190, 10],
      ],
      expect.anything(),
      6
    );
  });

  it("leaves the camera to a viewer who moved the map first", () => {
    const { fitBounds, rerender, fire } = follow({ view: at("urc"), relations: LOADING });
    fire("movestart", {});
    fire("movestart", { originalEvent: {} });
    rerender({ view: at("urc"), relations: found("bur") });
    expect(fitBounds).not.toHaveBeenCalled();
    rerender({ view: at("bur"), relations: found("urc") });
    expect(fitBounds).toHaveBeenCalledTimes(1);
  });

  it("stays put off the page, for a nation not on the map, and after an editor closes", () => {
    const { fitBounds, rerender } = follow({
      view: at("urc", { page: "front" }),
      relations: LOADING,
    });
    rerender({ view: at("faraway"), relations: found("bur") });
    expect(fitBounds).not.toHaveBeenCalled();
    rerender({ view: at("urc"), relations: found("bur") });
    rerender({ view: at("urc"), relations: LOADING, paused: true });
    rerender({ view: at("urc"), relations: found("bur") });
    expect(fitBounds).toHaveBeenCalledTimes(1);
  });

  it("centres a globe on the group, in the area the card leaves free", () => {
    mockIsFlat = false;
    const { fitBounds, flyTo } = follow({ view: at("oya"), relations: found("met") });
    expect(flyTo).toHaveBeenCalledTimes(1);
    // East of the group's middle: the card covers the right of the map
    const [lng, , zoom] = flyTo.mock.calls[0];
    expect(lng).toBeGreaterThan(182.5);
    expect(lng).toBeLessThan(200);
    expect(zoom).toBeLessThanOrEqual(6);
    expect(fitBounds).not.toHaveBeenCalled();
  });

  it("keeps clear of the phone sheet", () => {
    mockIsMobile = true;
    const { fitBounds } = follow({ view: at("urc"), relations: found("bur") });
    expect(fitBounds).toHaveBeenCalledWith(expect.anything(), freeAreaPadding(true), 6);
  });
});
