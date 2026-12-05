/**
 * Interaction tests for Step 4 (Transform): clicking nations on the map, dragging the ghost and its
 * move/rotate/scale handles, keyboard shortcuts, and live number fields in TransformBar.
 */
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { FeatureCollection } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import {
  TransformBar,
  type LiveTransformListener,
} from "~/components/maps/editor/building/TransformBar";
import {
  useTransformOverlay,
  type TransformOverlayOptions,
} from "~/components/maps/editor/hooks/useTransformOverlay";
import type { Pt } from "~/lib/maps/editor/drawing/sketch";
import {
  IDENTITY_TRANSFORM,
  INITIAL_TRANSFORM_DRAFT,
  type TransformValues,
} from "~/lib/maps/editor/drawing/transform";

type Handler = (e: object) => void;

const political: FeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: { _id: "caphiria", _displayName: "Caphiria" },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
            [0, 0],
          ],
        ],
      },
    },
    {
      type: "Feature",
      properties: { _id: "urcea", _displayName: "Urcea" },
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [15, 0],
            [25, 0],
            [25, 10],
            [15, 10],
            [15, 0],
          ],
        ],
      },
    },
  ],
};

function fakeMap() {
  const handlers = new Map<string, Handler[]>();
  const canvas = document.createElement("canvas");
  const container = document.createElement("div");
  const setData = jest.fn();
  let zoomOn = true;
  const map = {
    on: (type: string, fn: Handler) => {
      handlers.set(type, [...(handlers.get(type) ?? []), fn]);
    },
    off: (type: string, fn: Handler) => {
      handlers.set(
        type,
        (handlers.get(type) ?? []).filter((h) => h !== fn)
      );
    },
    // 1° = 10 px, north up
    project: ([lng, lat]: Pt) => ({ x: lng * 10, y: -lat * 10 }),
    unproject: ([x, y]: [number, number]) => ({ lng: x / 10, lat: -y / 10 }),
    getCanvas: () => canvas,
    getContainer: () => container,
    isStyleLoaded: () => true,
    getSource: () => ({ setData }),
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
  const click = (x: number, y: number) => {
    fire("mousedown", x, y);
    fire("mouseup", x, y);
  };
  return {
    map: map as unknown as MapLibreMap,
    fire,
    click,
    setData,
    canvas,
    zoomOn: () => zoomOn,
  };
}

function setupOverlay(over: Partial<TransformOverlayOptions> = {}) {
  const fake = fakeMap();
  const calls = {
    onToggleNation: jest.fn(),
    onLiveChange: jest.fn(),
    onCommit: jest.fn(),
    onStepBack: jest.fn(),
    onApply: jest.fn(),
    onUndo: jest.fn(),
  };
  const props: TransformOverlayOptions = {
    map: fake.map,
    active: true,
    visible: true,
    political,
    selected: [],
    values: IDENTITY_TRANSFORM,
    overlapping: false,
    ...calls,
    ...over,
  };
  const hook = renderHook((p: TransformOverlayOptions) => useTransformOverlay(p), {
    initialProps: props,
  });
  return { ...fake, ...calls, hook, props };
}

describe("useTransformOverlay", () => {
  it("toggles nations on map click and leaves empty-map drags to map pan", () => {
    const t = setupOverlay();
    expect(t.zoomOn()).toBe(false);

    // Click inside Caphiria ([0..10, 0..10] -> screen x 0..100, y -100..0)
    t.click(50, -50);
    expect(t.onToggleNation).toHaveBeenCalledWith("caphiria");

    // Drag on empty ocean does not call preventDefault or toggle a nation
    const down = t.fire("mousedown", 300, -50);
    t.fire("mousemove", 340, -50);
    t.fire("mouseup", 340, -50);
    expect(down.preventDefault).not.toHaveBeenCalled();
    expect(t.onToggleNation).toHaveBeenCalledTimes(1);

    t.hook.unmount();
    expect(t.zoomOn()).toBe(true);
  });

  it("drags inside the ghost to move it, emitting live values and committing once on release", () => {
    const t = setupOverlay({ selected: ["caphiria"] });
    const down = t.fire("mousedown", 50, -50);
    expect(down.preventDefault).toHaveBeenCalled();

    t.fire("mousemove", 80, -70);
    expect(t.onLiveChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ translateLng: 3, translateLat: 2 })
    );
    expect(t.onCommit).not.toHaveBeenCalled();

    t.fire("mouseup", 80, -70);
    expect(t.onLiveChange).toHaveBeenLastCalledWith(null);
    expect(t.onCommit).toHaveBeenCalledWith(
      expect.objectContaining({ translateLng: 3, translateLat: 2 })
    );
  });

  it("scales via a corner handle and rotates via the rotate handle", () => {
    const t = setupOverlay({ selected: ["caphiria"] });
    // Caphiria screen box: x 0..100, y -100..0; center (50, -50); NE corner (100, -100); rotate handle (50, -128)
    // Drag NE corner twice as far from center (50,-50) -> (150,-150)
    t.fire("mousedown", 100, -100);
    t.fire("mousemove", 150, -150);
    t.fire("mouseup", 150, -150);
    expect(t.onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ scaleFactor: expect.closeTo(2, 4) })
    );

    // Drag rotate handle (50, -128) to the left of center (-28, -50) -> +90° CCW
    t.fire("mousedown", 50, -128);
    t.fire("mousemove", -28, -50);
    t.fire("mouseup", -28, -50);
    expect(t.onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({ rotateDeg: expect.closeTo(90, 4) })
    );
  });

  it("handles Esc mid-drag, Esc idle, Enter, and Ctrl+Z", () => {
    const t = setupOverlay({ selected: ["caphiria"] });

    // Start moving ghost, then press Escape mid-drag
    t.fire("mousedown", 50, -50);
    t.fire("mousemove", 90, -50);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(t.onLiveChange).toHaveBeenLastCalledWith(null);
    expect(t.onStepBack).not.toHaveBeenCalled();
    expect(t.onCommit).not.toHaveBeenCalled();

    // Escape with no drag steps back
    fireEvent.keyDown(window, { key: "Escape" });
    expect(t.onStepBack).toHaveBeenCalledTimes(1);

    // Enter applies when nations are selected
    fireEvent.keyDown(window, { key: "Enter" });
    expect(t.onApply).toHaveBeenCalledTimes(1);

    // Ctrl+Z triggers transform undo; Ctrl+Shift+Z does not
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(t.onUndo).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey: true });
    expect(t.onUndo).toHaveBeenCalledTimes(1);
  });

  it("commits drags released outside the canvas via window mouseup and skips GeoJSON fallback when fill-political returns empty", () => {
    const t = setupOverlay({ selected: ["caphiria"] });
    t.fire("mousedown", 50, -50);
    t.fire("mousemove", 70, -50);
    window.dispatchEvent(new MouseEvent("mouseup"));
    expect(t.onCommit).toHaveBeenCalledWith(expect.objectContaining({ translateLng: 2 }));

    // When fill-political is present and queryRenderedFeatures returns [], ocean hover/click does not fall back
    const qrf = jest.fn(() => []);
    const mapAny = t.map as unknown as {
      getLayer: (id: string) => object | undefined;
      queryRenderedFeatures: typeof qrf;
    };
    mapAny.getLayer = (id: string) => (id === "fill-political" ? {} : undefined);
    mapAny.queryRenderedFeatures = qrf;
    t.click(50, -50); // inside Caphiria geometry, but mocked fill-political returns empty
    expect(qrf).toHaveBeenCalled();
    expect(t.onToggleNation).not.toHaveBeenCalled();
  });

  it("does not toggle an unrelated nation underneath a moved ghost and respects focused buttons/dialogs", () => {
    // Caphiria moved +15° E now sits right on top of Urcea ([15..25, 0..10])
    const t = setupOverlay({
      selected: ["caphiria"],
      values: { ...IDENTITY_TRANSFORM, translateLng: 15 },
    });
    // Clicking inside the moved ghost at (200, -50) must NOT toggle Urcea underneath
    t.click(200, -50);
    expect(t.onToggleNation).not.toHaveBeenCalled();

    // Enter on a focused button must not fire onApply
    const btn = document.createElement("button");
    document.body.appendChild(btn);
    btn.focus();
    fireEvent.keyDown(btn, { key: "Enter" });
    expect(t.onApply).not.toHaveBeenCalled();
    btn.remove();

    // Escape while a dialog has focus must not fire onStepBack
    const dlg = document.createElement("div");
    dlg.setAttribute("role", "dialog");
    const inner = document.createElement("button");
    dlg.appendChild(inner);
    document.body.appendChild(dlg);
    inner.focus();
    fireEvent.keyDown(inner, { key: "Escape" });
    expect(t.onStepBack).not.toHaveBeenCalled();
    dlg.remove();
  });
});

describe("TransformBar live number fields", () => {
  function makeChannel() {
    let listener: LiveTransformListener | null = null;
    return {
      channel: {
        subscribe: (fn: LiveTransformListener) => {
          listener = fn;
          return () => {
            listener = null;
          };
        },
      },
      emit: (v: TransformValues | null) => {
        act(() => {
          listener?.(v);
        });
      },
    };
  }

  it("updates number fields live during drags and lets the user edit them directly", () => {
    const { channel, emit } = makeChannel();
    const onDraftChange = jest.fn();
    const onApply = jest.fn();
    render(
      <TransformBar
        draft={{ ...INITIAL_TRANSFORM_DRAFT, selected: ["caphiria", "urcea"] }}
        liveChannel={channel}
        canUndo={false}
        outOfBounds={false}
        overlapName={null}
        isPending={false}
        onDraftChange={onDraftChange}
        onUndo={jest.fn()}
        onReset={jest.fn()}
        onOptions={jest.fn()}
        onApply={onApply}
        onCancel={jest.fn()}
      />
    );

    expect(screen.getByText("2 nations")).toBeInTheDocument();

    // Live drag values flow straight into the inputs
    emit({ translateLng: 4.5, translateLat: -2.25, rotateDeg: 15, scaleFactor: 1.25 });
    expect(screen.getByLabelText("Move East/West (°)")).toHaveValue(4.5);
    expect(screen.getByLabelText("Move North/South (°)")).toHaveValue(-2.25);
    expect(screen.getByLabelText("Rotate (°)")).toHaveValue(15);
    expect(screen.getByLabelText("Scale (%)")).toHaveValue(125);

    // Clearing live values returns to draft strings and direct edits call onDraftChange
    emit(null);
    fireEvent.change(screen.getByLabelText("Rotate (°)"), { target: { value: "45" } });
    expect(onDraftChange).toHaveBeenCalledWith(expect.objectContaining({ rotateDeg: "45" }));

    // Enter inside a number field applies when valid
    fireEvent.keyDown(screen.getByLabelText("Rotate (°)"), { key: "Enter" });
    expect(onApply).toHaveBeenCalledTimes(1);
  });

  it("shows alerts and disables Apply when out of bounds", () => {
    const { channel } = makeChannel();
    const { rerender } = render(
      <TransformBar
        draft={{ ...INITIAL_TRANSFORM_DRAFT, selected: ["caphiria"] }}
        liveChannel={channel}
        canUndo={false}
        outOfBounds={true}
        overlapName={null}
        isPending={false}
        onDraftChange={jest.fn()}
        onUndo={jest.fn()}
        onReset={jest.fn()}
        onOptions={jest.fn()}
        onApply={jest.fn()}
        onCancel={jest.fn()}
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent("±85°");
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();

    rerender(
      <TransformBar
        draft={{ ...INITIAL_TRANSFORM_DRAFT, selected: ["caphiria"] }}
        liveChannel={channel}
        canUndo={false}
        outOfBounds={false}
        overlapName="Valen"
        isPending={false}
        onDraftChange={jest.fn()}
        onUndo={jest.fn()}
        onReset={jest.fn()}
        onOptions={jest.fn()}
        onApply={jest.fn()}
        onCancel={jest.fn()}
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Overlaps Valen");
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
  });
});
