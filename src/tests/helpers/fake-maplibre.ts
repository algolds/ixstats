import type { Map as MapLibreMap } from "maplibre-gl";

type MapHandler = (...args: unknown[]) => void;

export interface FakeMapLayer {
  id: string;
  type: string;
  source?: string;
  paint: Record<string, unknown>;
  layout: Record<string, unknown>;
}

export interface FakeMapSource {
  type: string;
  data: unknown;
  setData: jest.Mock<void, [unknown]>;
}

export interface FakeMapLibre {
  map: MapLibreMap;
  sources: Map<string, FakeMapSource>;
  layers: Map<string, FakeMapLayer>;
  handlers: Map<string, Set<MapHandler>>;
  flyTo: jest.Mock;
  fitBounds: jest.Mock;
  jumpTo: jest.Mock;
  setPaintProperty: jest.Mock;
  setLayoutProperty: jest.Mock;
  emit: (event: string, ...args: unknown[]) => void;
}

/** Lightweight typed MapLibre fake for component/hook unit tests. */
export function createFakeMapLibre(options?: {
  zoom?: number;
  center?: { lng: number; lat: number };
  layers?: Array<{ id: string; type?: string; paint?: Record<string, unknown> }>;
}): FakeMapLibre {
  const sources = new Map<string, FakeMapSource>();
  const layers = new Map<string, FakeMapLayer>();
  const handlers = new Map<string, Set<MapHandler>>();

  for (const l of options?.layers ?? []) {
    layers.set(l.id, {
      id: l.id,
      type: l.type ?? "fill",
      paint: { ...(l.paint ?? {}) },
      layout: {},
    });
  }

  const flyTo = jest.fn();
  const fitBounds = jest.fn();
  const jumpTo = jest.fn();

  const setPaintProperty = jest.fn((id: string, prop: string, value: unknown) => {
    const layer = layers.get(id);
    if (layer) layer.paint[prop] = value;
  });

  const setLayoutProperty = jest.fn((id: string, prop: string, value: unknown) => {
    const layer = layers.get(id);
    if (layer) layer.layout[prop] = value;
  });

  const on = jest.fn((event: string, a: unknown, b?: unknown) => {
    const fn = (typeof a === "function" ? a : b) as MapHandler | undefined;
    if (!fn) return;
    const key = typeof a === "string" ? `${event}:${a}` : event;
    const set = handlers.get(key) ?? new Set<MapHandler>();
    set.add(fn);
    handlers.set(key, set);
  });

  const off = jest.fn((event: string, a: unknown, b?: unknown) => {
    const fn = (typeof a === "function" ? a : b) as MapHandler | undefined;
    if (!fn) return;
    const key = typeof a === "string" ? `${event}:${a}` : event;
    handlers.get(key)?.delete(fn);
  });

  const canvas = { style: { cursor: "" } };

  const raw = {
    getSource: jest.fn((id: string) => sources.get(id)),
    addSource: jest.fn((id: string, spec: { type: string; data?: unknown }) => {
      const source: FakeMapSource = {
        type: spec.type,
        data: spec.data,
        setData: jest.fn((next: unknown) => {
          source.data = next;
        }),
      };
      sources.set(id, source);
    }),
    removeSource: jest.fn((id: string) => {
      sources.delete(id);
    }),
    getLayer: jest.fn((id: string) => layers.get(id)),
    addLayer: jest.fn(
      (spec: {
        id: string;
        type: string;
        source?: string;
        paint?: Record<string, unknown>;
        layout?: Record<string, unknown>;
      }) => {
        layers.set(spec.id, {
          id: spec.id,
          type: spec.type,
          source: spec.source,
          paint: { ...(spec.paint ?? {}) },
          layout: { ...(spec.layout ?? {}) },
        });
      }
    ),
    removeLayer: jest.fn((id: string) => {
      layers.delete(id);
    }),
    setPaintProperty,
    setLayoutProperty,
    setFeatureState: jest.fn(),
    queryRenderedFeatures: jest.fn(() => []),
    getCanvas: jest.fn(() => canvas),
    getZoom: jest.fn(() => options?.zoom ?? 4),
    getCenter: jest.fn(() => options?.center ?? { lng: 0, lat: 0 }),
    isStyleLoaded: jest.fn(() => true),
    flyTo,
    fitBounds,
    jumpTo,
    on,
    off,
  };

  return {
    map: raw as never as MapLibreMap,
    sources,
    layers,
    handlers,
    flyTo,
    fitBounds,
    jumpTo,
    setPaintProperty,
    setLayoutProperty,
    emit: (event: string, ...args: unknown[]) => {
      for (const fn of handlers.get(event) ?? []) fn(...args);
    },
  };
}
