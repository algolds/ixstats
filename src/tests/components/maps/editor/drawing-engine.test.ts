/**
 * The drawing engine driven through a fake MapLibre map (1° = 10 px, north up): click to place, close on the first
 * point, freehand, drag a point, and the keys it takes from the editor.
 */
import { renderHook } from "@testing-library/react";
import type { Map as MapLibreMap } from "maplibre-gl";
import {
  useDrawingEngine,
  type DrawingEngineOptions,
} from "~/components/maps/editor/hooks/useDrawingEngine";
import type { Pt } from "~/lib/maps/editor/drawing/sketch";

type Handler = (e: unknown) => void;

function fakeMap() {
  const handlers = new Map<string, Handler[]>();
  const canvas = document.createElement("canvas");
  const container = document.createElement("div");
  let zoomOn = true;
  const map = {
    on: (type: string, fn: Handler) => handlers.set(type, [...(handlers.get(type) ?? []), fn]),
    off: (type: string, fn: Handler) =>
      handlers.set(
        type,
        (handlers.get(type) ?? []).filter((h) => h !== fn)
      ),
    project: ([lng, lat]: Pt) => ({ x: lng * 10, y: -lat * 10 }),
    unproject: ([x, y]: [number, number]) => ({ lng: x / 10, lat: -y / 10 }),
    getCanvas: () => canvas,
    getContainer: () => container,
    isStyleLoaded: () => true,
    getSource: () => ({ setData: jest.fn() }),
    addSource: jest.fn(),
    getLayer: () => undefined,
    addLayer: jest.fn(),
    removeLayer: jest.fn(),
    removeSource: jest.fn(),
    doubleClickZoom: {
      isEnabled: () => zoomOn,
      disable: () => (zoomOn = false),
      enable: () => (zoomOn = true),
    },
  };
  /** Fires a map mouse event at a screen point. */
  const fire = (type: string, x: number, y: number, mods: Partial<MouseEvent> = {}) => {
    const e = {
      point: { x, y },
      lngLat: { lng: x / 10, lat: -y / 10 },
      originalEvent: { button: 0, shiftKey: false, altKey: false, ...mods },
      preventDefault: jest.fn(),
    };
    for (const h of handlers.get(type) ?? []) h(e);
    return e;
  };
  const click = (x: number, y: number, mods?: Partial<MouseEvent>) => {
    fire("mousedown", x, y, mods);
    fire("mouseup", x, y, mods);
  };
  return { map: map as unknown as MapLibreMap, fire, click, zoomOn: () => zoomOn };
}

function setup(over: Partial<DrawingEngineOptions> = {}) {
  const fake = fakeMap();
  const calls = {
    onChange: jest.fn(),
    onFinish: jest.fn(),
    onStepBack: jest.fn(),
    onApply: jest.fn(),
    onUndo: jest.fn(),
  };
  const props: DrawingEngineOptions = {
    map: fake.map,
    active: true,
    visible: true,
    kind: "polygon",
    phase: "drawing",
    points: [],
    planetKm: 6371,
    ...calls,
    ...over,
  };
  const hook = renderHook((p: DrawingEngineOptions) => useDrawingEngine(p), {
    initialProps: props,
  });
  return { ...fake, ...calls, hook, props };
}

const square: Pt[] = [
  [0, 0],
  [10, 0],
  [10, -10],
];

describe("drawing", () => {
  it("places a point per click and turns double-click zoom off while active", () => {
    const t = setup();
    expect(t.zoomOn()).toBe(false);
    t.click(20, 30);
    expect(t.onChange).toHaveBeenLastCalledWith([[2, -3]]);
    t.hook.unmount();
    expect(t.zoomOn()).toBe(true);
  });

  it("ignores a second click on the last point (a double-click's first half)", () => {
    const t = setup({ points: [[2, -3]] });
    t.click(21, 31);
    expect(t.onChange).not.toHaveBeenCalled();
  });

  it("finishes when the first point is clicked once the shape can close", () => {
    const t = setup({ points: square });
    t.click(1, 1);
    expect(t.onFinish).toHaveBeenCalledWith(square);
    expect(t.onChange).not.toHaveBeenCalled();
  });

  it("draws freehand past 4 px and closes a stroke released near its start", () => {
    const t = setup();
    t.fire("mousedown", 0, 0);
    for (const [x, y] of [
      [50, 0],
      [100, 0],
      [100, 50],
      [100, 100],
      [50, 100],
      [5, 5],
    ] as const)
      t.fire("mousemove", x, y);
    t.fire("mouseup", 5, 5);
    const drawn = t.onChange.mock.calls[0]![0] as Pt[];
    expect(drawn.length).toBeGreaterThanOrEqual(4);
    expect(drawn[0]).toEqual([0, -0]);
    expect(t.onFinish).toHaveBeenCalledWith(drawn);
  });
});

describe("snapping", () => {
  // A coast along lat 0: anything within the tolerance lands on it
  const snap = jest.fn((p: Pt, tol: number) =>
    Math.abs(p[1]) <= tol ? { point: [p[0], 0] as Pt, label: "coast" } : null
  );

  it("places a click near the coast on it, and Alt places it freely", () => {
    const t = setup({ snap });
    t.click(50, 5);
    expect(t.onChange).toHaveBeenLastCalledWith([[5, 0]]);
    t.click(80, 5, { altKey: true });
    expect(t.onChange).toHaveBeenLastCalledWith([[8, -0.5]]);
  });

  it("asks the layers inside ±180 and keeps the point on the world copy it was drawn on", () => {
    const t = setup({ snap, points: [[365, -0.5]] });
    t.click(3700, 5);
    expect(snap).toHaveBeenLastCalledWith([10, -0.5], expect.any(Number));
    expect(t.onChange).toHaveBeenLastCalledWith([
      [365, -0.5],
      [370, 0],
    ]);
  });

  it("traces along the line between two snapped clicks", () => {
    const trace = jest.fn((): Pt[] => [
      [2, 0],
      [3, 0],
    ]);
    const t = setup({ snap, trace, points: [[1, 0]] });
    t.click(50, 5);
    expect(trace).toHaveBeenCalledWith([1, 0], [5, 0], expect.any(Number));
    expect(t.onChange).toHaveBeenLastCalledWith([
      [1, 0],
      [2, 0],
      [3, 0],
      [5, 0],
    ]);
  });
});

describe("editing", () => {
  it("drags a point and commits once, on release", () => {
    const t = setup({ phase: "editing", points: square });
    t.fire("mousedown", 100, 0);
    t.fire("mousemove", 150, 0);
    expect(t.onChange).not.toHaveBeenCalled();
    t.fire("mouseup", 150, 0);
    expect(t.onChange).toHaveBeenCalledWith([
      [0, 0],
      [15, -0],
      [10, -10],
    ]);
  });

  it("leaves a press on empty map to the map's own pan", () => {
    const t = setup({ phase: "editing", points: square });
    const down = t.fire("mousedown", 500, 500);
    expect(down.preventDefault).not.toHaveBeenCalled();
  });
});

describe("keys", () => {
  const key = (k: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
    document.body.dispatchEvent(e);
    return e;
  };

  it("takes Ctrl+Z from the editor's saved-map undo", () => {
    const t = setup({ points: square });
    const editorUndo = jest.fn();
    window.addEventListener("keydown", editorUndo);
    key("z", { ctrlKey: true });
    expect(t.onUndo).toHaveBeenCalled();
    expect(editorUndo).not.toHaveBeenCalled();
    window.removeEventListener("keydown", editorUndo);
  });

  it("finishes on Enter, steps back on Esc, applies on Enter once finished", () => {
    const t = setup({ points: square });
    key("Enter");
    expect(t.onFinish).toHaveBeenCalledWith(square);
    key("Escape");
    expect(t.onStepBack).toHaveBeenCalled();
    t.hook.rerender({ ...t.props, phase: "editing" });
    key("Enter");
    expect(t.onApply).toHaveBeenCalled();
  });

  it("removes the last point on Backspace while drawing", () => {
    const t = setup({ points: square });
    key("Backspace");
    expect(t.onChange).toHaveBeenCalledWith(square.slice(0, -1));
  });
});
