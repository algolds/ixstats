/**
 * What the map draws around its data: a realm's credit line is always shown with IxStates' own (the realm's art may be
 * licensed on condition of credit); a wiki-supplied popup title is text, never HTML; and the deck.gl transport
 * overlay is held back while the projection is the dynamic globe-to-mercator expression deck.gl throws on (the editor
 * crashed on it), and added again once the projection is plain.
 *
 * Folds: src/tests/components/maps/map-credit-line.test.tsx,
 * src/tests/components/maps/coordinates-map-embed-popup.test.tsx,
 * src/tests/components/maps/deck-transport-overlay-projection.test.tsx
 */
import { act, render, renderHook, screen } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";

// deck.gl's MapboxOverlay reads the map's projection spec on add, on every setProps and on every
// render, and throws on anything but "globe"/"mercator". This stand-in keeps that behaviour.
jest.mock("@deck.gl/mapbox", () => {
  type Spec = { type?: string | Array<string | number | string[]> };
  type ProjectionMap = { getProjection(): Spec | undefined };
  const assertSupported = (map: ProjectionMap | undefined) => {
    const type = map?.getProjection()?.type;
    if (type !== undefined && type !== "globe" && type !== "mercator") {
      throw new Error("Unsupported projection");
    }
  };
  class MapboxOverlay {
    private map: ProjectionMap | undefined;
    onAdd(map: ProjectionMap) {
      assertSupported(map);
      this.map = map;
      return document.createElement("div");
    }
    setProps() {
      assertSupported(this.map);
    }
    onRemove() {
      this.map = undefined;
    }
    finalize() {}
    getDefaultPosition() {
      return "top-left";
    }
  }
  return { MapboxOverlay };
});
jest.mock("@deck.gl/layers", () => ({
  ArcLayer: class {},
  ColumnLayer: class {},
  PathLayer: class {},
}));

import type { MapLayerData } from "~/components/maps/core/IxWorldMap";
import { useWorldMapInteractions } from "~/components/maps/core/hooks/useWorldMapInteractions";
import standardStyle from "~/lib/map-styles/standard.json";
import { MapKeyboardControls } from "~/components/maps/core/MapKeyboardControls";
import {
  applyRealmMapStyle,
  resolveMapStyleFont,
} from "~/components/maps/core/hooks/useWorldMapLayers";
import { DeckTransportOverlay } from "~/components/maps/overlays/DeckTransportOverlay";
import { buildPopupTitleNode } from "~/components/maps/widgets/CoordinatesMapEmbed";
import type { RealmMapStyle } from "~/lib/maps/realm-map-styles";

describe("the map's credit block", () => {
  it("shows the realm's credit line above IxStates' own", () => {
    render(
      <MapKeyboardControls
        mapRef={{ current: null }}
        attribution="Map: Eurth community, via eurth-map by Seth Harrison"
      />
    );
    const credit = screen.getByText("Map: Eurth community, via eurth-map by Seth Harrison");
    const block = screen.getByText(/© 2026 Ixnay/);
    expect(block).toContainElement(credit);
    expect(block.textContent).toMatch(/^Map: Eurth community.*© 2026 Ixnay/);
  });
});

describe("a coordinates embed's popup", () => {
  it("renders a wiki-supplied title as text, never as HTML", () => {
    const title = "<img src=x onerror=alert(1)>";
    const node = buildPopupTitleNode(title);
    expect(node.querySelector("img")).toBeNull();
    expect(node.textContent).toBe(title);
  });
});

describe("the deck.gl transport overlay and the projection", () => {
  type ProjectionType = string | Array<string | number | string[]>;
  const DYNAMIC: ProjectionType = [
    "interpolate",
    ["linear"],
    ["zoom"],
    2.5,
    "globe",
    5.5,
    "mercator",
  ];
  interface FakeControl {
    onAdd(map: FakeMap): HTMLElement;
    onRemove(map: FakeMap): void;
  }
  /** The slice of a MapLibre map the overlay touches, with `render` emitted by the test. */
  class FakeMap {
    controls: FakeControl[] = [];
    private listeners = new Map<string, Set<() => void>>();
    constructor(public projectionType: ProjectionType | undefined) {}
    getProjection() {
      return this.projectionType === undefined ? undefined : { type: this.projectionType };
    }
    getZoom() {
      return 6;
    }
    on(event: string, handler: () => void) {
      const set = this.listeners.get(event) ?? new Set<() => void>();
      set.add(handler);
      this.listeners.set(event, set);
    }
    off(event: string, handler: () => void) {
      this.listeners.get(event)?.delete(handler);
    }
    emit(event: string) {
      for (const handler of [...(this.listeners.get(event) ?? [])]) handler();
    }
    addControl(control: FakeControl) {
      control.onAdd(this);
      this.controls.push(control);
    }
    removeControl(control: FakeControl) {
      this.controls = this.controls.filter((c) => c !== control);
      control.onRemove(this);
    }
  }
  const mount = (map: FakeMap) =>
    render(<DeckTransportOverlay map={map as unknown as MapLibreMap} segments={[]} visible />);

  it("holds the deck control back while the projection is the dynamic expression", () => {
    const map = new FakeMap(DYNAMIC);
    expect(() => mount(map)).not.toThrow();
    expect(map.controls).toHaveLength(0);
  });

  it("removes the deck control when the projection turns dynamic and re-adds it when plain again", () => {
    const map = new FakeMap("mercator");
    mount(map);
    const first = map.controls[0];

    map.projectionType = DYNAMIC;
    expect(() => act(() => map.emit("render"))).not.toThrow();
    expect(map.controls).toHaveLength(0);

    map.projectionType = "mercator";
    act(() => map.emit("render"));
    expect(map.controls).toHaveLength(1);
    expect(map.controls[0]).not.toBe(first);
  });
});

describe("live /maps saved style palette, font, and graticule grid", () => {
  it("applies custom palette, label font, and graticule visibility and reverts to the defaults when cleared", () => {
    const knownLayers = new Set([
      "ocean-background",
      "fill-background",
      "fill-political",
      "stroke-political",
      "selected-country-fill",
      "selected-country-outline",
      "country-name-labels",
      "capitals-label",
      "graticule-lines",
    ]);
    const paint = new Map<string, unknown>();
    const layout = new Map<string, unknown>();
    const fakeMap = {
      getLayer: (id: string) => (knownLayers.has(id) ? { id } : undefined),
      setPaintProperty: (id: string, prop: string, val: unknown) => {
        paint.set(`${id}:${prop}`, val);
      },
      setLayoutProperty: (id: string, prop: string, val: unknown) => {
        layout.set(`${id}:${prop}`, val);
      },
    } as unknown as MapLibreMap;

    const customStyle: RealmMapStyle = {
      id: "parchment",
      name: "Parchment Atlas",
      preset: "custom",
      layers: ["background", "political", "labels"],
      palette: {
        ocean: "#102a43",
        land: "#f0e6d2",
        border: "#5c4033",
        borderWidth: 2.2,
        labelColor: "#1f140d",
        highlightColor: "#c2410c",
        defaultNationFill: "#d6c3a5",
      },
      labelFont: "serif",
      showGrid: true,
    };

    applyRealmMapStyle(fakeMap, customStyle);
    expect(paint.get("ocean-background:background-color")).toBe("#102a43");
    expect(paint.get("fill-background:fill-color")).toBe("#f0e6d2");
    expect(paint.get("fill-political:fill-color")).toEqual([
      "coalesce",
      ["get", "_fillColor"],
      "#d6c3a5",
    ]);
    expect(paint.get("stroke-political:line-color")).toBe("#5c4033");
    expect(paint.get("stroke-political:line-width")).toBe(2.2);
    expect(paint.get("selected-country-outline:line-color")).toBe("#c2410c");
    expect(paint.get("country-name-labels:text-color")).toBe("#1f140d");
    expect(layout.get("country-name-labels:text-font")).toEqual(resolveMapStyleFont("serif"));
    expect(layout.get("graticule-lines:visibility")).toBe("visible");

    // Switching showGrid off hides graticule lines
    applyRealmMapStyle(fakeMap, { ...customStyle, showGrid: false });
    expect(layout.get("graticule-lines:visibility")).toBe("none");

    // Clearing activeStyle reverts cleanly to the defaults
    applyRealmMapStyle(fakeMap, null);
    expect(paint.get("ocean-background:background-color")).toBe("#b3cde0");
    expect(paint.get("fill-background:fill-color")).toBe("#e8e5da");
    expect(paint.get("country-name-labels:text-color")).toBe("#2c2c2c");
    expect(layout.get("graticule-lines:visibility")).toBe("visible");
  });
});

describe("the selected nation's highlight", () => {
  type Layer = { id: string; type: string };
  const FILL = "selected-country-fill";
  const OUTLINE = "selected-country-outline";
  const layers = [
    {
      type: "political",
      visible: true,
      data: {
        type: "FeatureCollection",
        features: [{ type: "Feature", geometry: null, properties: { _countryId: "urc" } }],
      },
    },
  ] as unknown as MapLayerData[];

  function fakeMap(initial: Layer[]) {
    let stack: Layer[] = [...initial];
    let selected: object | undefined;
    const listeners = new Map<string, Set<() => void>>();
    const canvas = document.createElement("canvas");
    const put = (layer: Layer, before?: string) => {
      const at = before === undefined ? -1 : stack.findIndex(({ id }) => id === before);
      stack.splice(at < 0 ? stack.length : at, 0, layer);
    };
    const map = {
      on: (type: string, fn: () => void) =>
        listeners.set(type, (listeners.get(type) ?? new Set()).add(fn)),
      off: (type: string, fn: () => void) => listeners.get(type)?.delete(fn),
      getCanvas: () => canvas,
      getCanvasContainer: () => canvas,
      getSource: () => ({}),
      getLayer: (id: string) => stack.find((layer) => layer.id === id),
      getLayersOrder: () => stack.map(({ id }) => id),
      addLayer: put,
      moveLayer: (id: string, before?: string) => {
        const layer = stack.find((l) => l.id === id)!;
        stack = stack.filter((l) => l !== layer);
        put(layer, before);
      },
      setPaintProperty: () => {},
      removeFeatureState: () => (selected = undefined),
      setFeatureState: (_feature: object, state: object) => (selected = state),
    } as unknown as MapLibreMap;
    return {
      map,
      add: put,
      isSelected: () => selected,
      place: (id: string) => stack.findIndex((layer) => layer.id === id),
      all: () => stack,
      reload: () => {
        stack = [...initial];
        selected = undefined;
        listeners.get("style.load")?.forEach((fn) => fn());
      },
    };
  }
  const select = (map: MapLibreMap) =>
    renderHook(
      ({ shown }: { shown: MapLayerData[] }) =>
        useWorldMapInteractions({
          map,
          isLoaded: true,
          layers: shown,
          selectedCountryId: "urc",
          labelFeaturesRef: { current: null },
          tooltipPopupRef: { current: null },
        }),
      { initialProps: { shown: layers } }
    );
  const expectReadable = ({ place, all }: ReturnType<typeof fakeMap>) => {
    expect(place(FILL)).toBeGreaterThan(place("fill-political"));
    for (const [at, { id, type }] of all().entries()) {
      if (type === "symbol" || id.startsWith("overlay-")) expect(at).toBeGreaterThan(place(FILL));
      if (type === "fill") expect(at).toBeLessThan(place(OUTLINE));
    }
  };

  it("lies under provinces, cities and names, with its outline over every fill, also after a style reload", () => {
    const fake = fakeMap(standardStyle.layers);
    select(fake.map);
    expectReadable(fake);
    expect(fake.isSelected()).toEqual({ selected: true });

    fake.reload();
    expectReadable(fake);
    expect(fake.isSelected()).toEqual({ selected: true });
  });

  it("is put in place when the map's own layers come after it", () => {
    const fake = fakeMap([{ id: "ocean-labels", type: "symbol" }]);
    const { rerender } = select(fake.map);
    fake.add({ id: "fill-political", type: "fill" });
    fake.add({ id: "overlay-subdivisions-fill", type: "fill" });
    fake.add({ id: "country-name-labels", type: "symbol" });

    rerender({ shown: [...layers] });
    expect(fake.all().map(({ id }) => id)).toEqual([
      "ocean-labels",
      "fill-political",
      FILL,
      "overlay-subdivisions-fill",
      "country-name-labels",
      OUTLINE,
    ]);
  });
});
