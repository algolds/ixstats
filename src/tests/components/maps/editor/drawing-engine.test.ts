/**
 * The drawing engine driven through a fake MapLibre map (1° = 10 px, north up): click to place, close on the first
 * point, freehand, drag a point, and the keys it takes from the editor; region drawing on it, and route editing's
 * engine keys.
 */
jest.mock("~/components/maps/core/hooks/useRealmMapDisplay", () => ({
  useRealmPlanetRadius: () => 6371,
}));

import { act, renderHook } from "@testing-library/react";
import type { Polygon } from "geojson";
import type { EditorMode } from "~/hooks/useMapEditor";
import { useRegionDraw } from "~/components/maps/editor/hooks/useRegionDraw";
import { useInteriorLineDraw } from "~/components/maps/editor/hooks/useInteriorLineDraw";
import { useRouteEdit } from "~/components/maps/editor/hooks/useRouteEdit";
import { buildBoxFeatures, guardReentry } from "~/components/maps/editor/hooks/overlay-primitives";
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
    on: (type: string, a: string | Handler, b?: Handler) => {
      const key = typeof a === "string" ? `${type}:${a}` : type;
      handlers.set(key, [...(handlers.get(key) ?? []), (b ?? a) as Handler]);
    },
    off: (type: string, a: string | Handler, b?: Handler) => {
      const key = typeof a === "string" ? `${type}:${a}` : type;
      handlers.set(
        key,
        (handlers.get(key) ?? []).filter((h) => h !== (b ?? a))
      );
    },
    dragPan: { enable: jest.fn(), disable: jest.fn() },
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
  /** Fires a layer event (route editing listens per layer). */
  const fireLayer = (key: string, e: object) => {
    for (const h of handlers.get(key) ?? []) h({ preventDefault: jest.fn(), ...e });
  };
  return { map: map as unknown as MapLibreMap, fire, fireLayer, click, zoomOn: () => zoomOn };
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

  it("computes finite, small snap tolerance when unproject wraps across ±180° or the map is rotated 90°", () => {
    const t = setup({ snap, points: [[365, -0.5]] });
    // Simulate MapLibre unproject returning wrapped [-180, 180] longitudes and 90°-rotated axes
    const wrappedMap = t.map as unknown as {
      project: (p: Pt) => { x: number; y: number };
      unproject: (p: [number, number]) => { lng: number; lat: number };
    };
    wrappedMap.project = ([lng, lat]: Pt) => ({ x: lat * 10, y: lng * 10 });
    wrappedMap.unproject = ([x, y]: [number, number]) => ({
      lng: (((y / 10 + 180) % 360) + 360) % 360 - 180,
      lat: x / 10,
    });
    t.click(0, 3650);
    const tol = snap.mock.calls.at(-1)?.[1] as number;
    expect(tol).toBeGreaterThan(0.5);
    expect(tol).toBeLessThan(2);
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

  it("commits a drag released outside the map canvas via window mouseup and clears Space on blur", () => {
    const t = setup({ phase: "editing", points: square });
    t.fire("mousedown", 100, 0);
    t.fire("mousemove", 140, 0);
    window.dispatchEvent(new MouseEvent("mouseup"));
    expect(t.onChange).toHaveBeenCalledWith([
      [0, 0],
      [14, -0],
      [10, -10],
    ]);

    // Holding Space then losing window focus must not leave Space stuck
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }));
    window.dispatchEvent(new Event("blur"));
    const down = t.fire("mousedown", 100, 0);
    expect(down.preventDefault).toHaveBeenCalled();
  });

  it("clears hovered vertex after Delete and mouseout, and ignores Ctrl+Shift+Z", () => {
    const t = setup({ points: square });
    t.fire("mousemove", 100, 0); // hover vertex 1
    key("Delete");
    expect(t.onChange).toHaveBeenCalledTimes(1);
    key("Delete"); // second Delete without moving mouse must not remove another vertex
    expect(t.onChange).toHaveBeenCalledTimes(1);

    t.fire("mousemove", 0, 0); // hover vertex 0
    t.fire("mouseout", 0, 0);
    key("Delete");
    expect(t.onChange).toHaveBeenCalledTimes(1);

    key("z", { ctrlKey: true, shiftKey: true });
    expect(t.onUndo).not.toHaveBeenCalled();

    // Enter on a focused button and Escape inside a dialog must not fire drawing actions
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    btn.focus();
    btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(t.onFinish).not.toHaveBeenCalled();
    expect(t.onApply).not.toHaveBeenCalled();
    btn.remove();

    const dlg = document.createElement("div");
    dlg.setAttribute("role", "dialog");
    const inner = document.createElement("button");
    dlg.appendChild(inner);
    document.body.appendChild(dlg);
    inner.focus();
    inner.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })
    );
    expect(t.onStepBack).not.toHaveBeenCalled();
    dlg.remove();
  });
});

describe("keys", () => {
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

const key = (k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(e);
  return e;
};

describe("a tool that lets Esc and Ctrl+Z through when nothing is drawn", () => {
  it("passes them to the editor while empty and keeps them once a point is down", () => {
    const t = setup({ passWhenEmpty: true });
    expect(key("Escape").defaultPrevented).toBe(false);
    expect(key("z", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(t.onStepBack).not.toHaveBeenCalled();
    t.hook.rerender({ ...t.props, points: [[1, 1]] });
    expect(key("Escape").defaultPrevented).toBe(true);
    expect(t.onStepBack).toHaveBeenCalled();
  });
});

describe("drawing a region", () => {
  const country: Polygon = {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [20, 0],
        [20, -20],
        [0, -20],
        [0, 0],
      ],
    ],
  };

  function region(mode: EditorMode = "add-subdivision") {
    const fake = fakeMap();
    const onDrawComplete = jest.fn();
    const hook = renderHook(
      (m: EditorMode) =>
        useRegionDraw({
          map: fake.map,
          isLoaded: true,
          mode: m,
          features: [],
          countryGeometry: country,
          onDrawComplete,
          snapEnabled: true,
        }),
      { initialProps: mode }
    );
    return { ...fake, hook, onDrawComplete };
  }

  it("draws on the engine, snaps to the nation's border and saves the shape clipped to it", () => {
    const r = region();
    act(() => r.click(50, -3)); // 0.3° from the border at lat 0: snaps onto it
    act(() => r.click(150, -50));
    act(() => r.click(50, -150));
    expect(r.hook.result.current.drawVertices[0]).toEqual([5, 0]);
    act(() => r.hook.result.current.saveDraw());
    expect(r.onDrawComplete).toHaveBeenCalledWith(expect.objectContaining({ type: "Polygon" }));
    expect(r.hook.result.current.drawVertices).toEqual([]);
  });

  it("starts afresh in another tool, drops abandoned drafts on return, and stops listening outside drawing tools", () => {
    const r = region();
    act(() => r.click(50, -50));
    r.hook.rerender("add-lake");
    expect(r.hook.result.current.drawVertices).toEqual([]);
    r.hook.rerender("view");
    act(() => r.click(60, -60));
    expect(r.hook.result.current.drawVertices).toEqual([]);
    // Returning to add-subdivision must not revive the earlier abandoned vertex
    r.hook.rerender("add-subdivision");
    expect(r.hook.result.current.drawVertices).toEqual([]);
  });
});

describe("route editing's engine keys", () => {
  const vertex = (index: number) => ({
    point: { x: 0, y: 0 },
    features: [
      { properties: { vertexIndex: index }, geometry: { type: "Point", coordinates: [0, 0] } },
    ],
  });

  function route() {
    const fake = fakeMap();
    const onRouteVerticesUpdate = jest.fn();
    renderHook(() =>
      useRouteEdit({
        map: fake.map,
        isLoaded: true,
        mode: "edit-route",
        editingRouteVertices: [
          [0, 0],
          [1, 1],
          [2, 2],
        ],
        onRouteVerticesUpdate,
      })
    );
    return { ...fake, onRouteVerticesUpdate };
  }

  it("removes a point on Alt-click", () => {
    const r = route();
    r.fireLayer("mousedown:editor-route-edit-vertices-layer", {
      ...vertex(1),
      originalEvent: { altKey: true },
    });
    expect(r.onRouteVerticesUpdate).toHaveBeenCalledWith([
      [0, 0],
      [2, 2],
    ]);
  });

  it("removes the hovered point on Delete", () => {
    const r = route();
    r.fireLayer("mouseenter:editor-route-edit-vertices-layer", vertex(2));
    key("Delete");
    expect(r.onRouteVerticesUpdate).toHaveBeenCalledWith([
      [0, 0],
      [1, 1],
    ]);
  });
});

describe("interior line drawing on the shared engine", () => {
  const country: Polygon = {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [20, 0],
        [20, -20],
        [0, -20],
        [0, 0],
      ],
    ],
  };

  function lineTool(mode: EditorMode, initialPoints: Pt[] = []) {
    const fake = fakeMap();
    const onApply = jest.fn();
    let current = initialPoints;
    const onChange = jest.fn((next: Pt[]) => {
      current = next;
      hook.rerender({ mode, points: current });
    });
    const hook = renderHook(
      (p: { mode: EditorMode; points: Pt[] }) =>
        useInteriorLineDraw({
          map: fake.map,
          isLoaded: true,
          mode: p.mode,
          points: p.points,
          features: [],
          countryGeometry: country,
          onChange,
          onApply,
          snapEnabled: true,
        }),
      { initialProps: { mode, points: initialPoints } }
    );
    return { ...fake, hook, onChange, onApply, points: () => current };
  }

  it("draws a route/river/split line, enters editing on Enter, applies on second Enter, and supports undo/Esc", () => {
    const t = lineTool("split-subdivision");
    // Empty: Esc passes through to editor
    expect(key("Escape").defaultPrevented).toBe(false);

    // Click near border at lat 0 -> snaps onto border; click inside -> second point (y=100 -> lat=-10)
    act(() => t.click(50, -3));
    act(() => t.click(150, 100));
    expect(t.points()).toEqual([
      [5, 0],
      [15, -10],
    ]);

    // First Enter switches to editing; second Enter calls onApply
    act(() => {
      key("Enter");
    });
    expect(t.hook.result.current.phase).toBe("editing");
    expect(t.onApply).not.toHaveBeenCalled();

    act(() => {
      key("Enter");
    });
    expect(t.onApply).toHaveBeenCalledTimes(1);

    // Esc from editing steps back to drawing; second Esc clears the line
    act(() => {
      key("Escape");
    });
    expect(t.hook.result.current.phase).toBe("drawing");
    act(() => {
      key("Escape");
    });
    expect(t.points()).toEqual([]);
  });

  it("undoes points on Ctrl+Z and drops non-finite globe box features safely", () => {
    const t = lineTool("add-route");
    act(() => t.click(20, -20));
    act(() => t.click(60, -60));
    expect(t.points()).toHaveLength(2);
    act(() => {
      key("z", { ctrlKey: true });
    });
    expect(t.points()).toHaveLength(1);

    // guardReentry prevents nested calls
    let calls = 0;
    const guarded = guardReentry(() => {
      calls++;
      if (calls === 1) guarded();
    });
    guarded();
    expect(calls).toBe(1);

    // buildBoxFeatures drops off-globe NaN unprojections cleanly
    const nanMap = {
      unproject: () => ({ lng: Number.NaN, lat: 0 }),
    } as unknown as MapLibreMap;
    expect(
      buildBoxFeatures(
        nanMap,
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
          { x: 0, y: 10 },
        ],
        { x: 5, y: -28 },
        [0, 0]
      )
    ).toEqual([]);
  });
});
