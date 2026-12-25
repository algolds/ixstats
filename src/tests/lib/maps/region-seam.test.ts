import type { PrismaClient } from "@prisma/client";
import type { MultiPolygon, Polygon, Position } from "geojson";
import { act, renderHook } from "@testing-library/react";
import {
  useSubdivisionVertexEdit,
  type SaveRegionShape,
} from "~/components/maps/editor/hooks/useSubdivisionVertexEdit";
import type { EditorFeature, EditorMode } from "~/hooks/useMapEditor";
import { polygonal } from "~/hooks/map-editor/history-coercion";
import { sketchArea } from "~/lib/maps/editor/drawing/sketch";
import {
  clipAndValidatePolygon,
  COUNTRY_BORDER_SQL,
  resetPostGISCache,
} from "~/lib/maps/geo-validation";
import { clipGeometryToBorder } from "~/lib/maps/province-importer/topology";
import { unwrappedGeom } from "~/lib/maps/wide-shapes";
import { createFakeMapLibre } from "~/tests/helpers/fake-maplibre";

type Area = Polygon | MultiPolygon;

const box = (west: number, south: number, east: number, north: number): Position[] => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
  [west, south],
];
const area = (...rings: Position[][]): Polygon => ({ type: "Polygon", coordinates: rings });

/** A nation from 170° to -170°, stored as nations across 180° are: one ring that jumps from 180 to -170. */
const NATION = area(box(170, 0, -170, 10));
/** A region from 178° to -178° inside it, in each form it can come in. */
const FORMS: [string, Area][] = [
  [
    "as the draw tool hands it over",
    sketchArea([
      [178, 2],
      [182, 2],
      [182, 4],
      [178, 4],
    ])!,
  ],
  ["past 180°", area(box(178, 2, 182, 4))],
  ["as a ring that jumps at 180°", area(box(178, 2, -178, 4))],
];

const partsOf = (g: Area) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates);
/** Each part's west, south, east and north, west to east. */
const extents = (g: Area) =>
  partsOf(g)
    .map(([ring]) => {
      const [lngs, lats] = [0, 1].map((axis) => ring!.map((p) => p[axis]!));
      return [Math.min(...lngs!), Math.min(...lats!), Math.max(...lngs!), Math.max(...lats!)];
    })
    .sort((a, b) => a[0]! - b[0]!);
const WHOLE = [
  [-180, 2, -178, 4],
  [178, 2, 180, 4],
];

describe("a region across 180°", () => {
  it.each(FORMS)("is cut to its nation's border whole, %s", (_form, region) => {
    const geometry = clipGeometryToBorder(region, NATION);
    expect(extents(geometry)).toEqual(WHOLE);
  });

  it("loses only what lies outside the nation", () => {
    const geometry = clipGeometryToBorder(area(box(168, 2, 182, 4)), NATION);
    expect(extents(geometry)).toEqual([
      [-180, 2, -178, 4],
      [170, 2, 180, 4],
    ]);
  });

  it("is sent to the server in its stored form, also when it or a neighbour was dragged past 180°", () => {
    for (const [, region] of FORMS) expect(extents(polygonal(region) as Area)).toEqual(WHOLE);
    const plain = area(box(10, 0, 20, 10));
    expect(polygonal(plain)).toBe(plain);
  });

  it("saves a region that doesn't cross as before", () => {
    const region = area(box(12, 2, 14, 4));
    expect(clipGeometryToBorder(region, area(box(10, 0, 20, 10)))).toEqual(region);
  });
});

describe("reshaping a region", () => {
  /** Opens the region for reshaping on a map where a pointer event carries its own lng and lat. */
  const reshape = (geometry: Area, nation: Area = NATION, beside?: Area) => {
    const fake = createFakeMapLibre();
    const canvas = document.createElement("canvas");
    Object.assign(fake.map, {
      getCanvas: () => canvas,
      dragPan: { enable: jest.fn(), disable: jest.fn() },
      setFilter: jest.fn(),
    });
    fake.map.addSource("editor-subdivisions", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    Object.assign(fake.sources.get("editor-subdivisions")!, { updateData: jest.fn() });
    fake.map.addLayer({
      id: "editor-subdivisions-fill",
      type: "fill",
      source: "editor-subdivisions",
    });
    fake.map.addSource("editor-vedit-polygon", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
    const onGeometryUpdate = jest.fn<ReturnType<SaveRegionShape>, Parameters<SaveRegionShape>>(
      async () => true
    );
    const onDirtyChange = jest.fn<void, [boolean]>();
    const region: EditorFeature = {
      id: "r1",
      type: "subdivision",
      name: "Seam",
      geometry,
      properties: {},
    };
    // The same objects on each render, as the editor holds them
    const features = beside ? [region, { ...region, id: "beside", geometry: beside }] : [region];
    const { result, unmount, rerender } = renderHook(
      (mode: EditorMode) =>
        useSubdivisionVertexEdit({
          map: fake.map,
          isLoaded: true,
          mode,
          selectedFeature: region,
          features,
          countryGeometry: nation,
          onGeometryUpdate,
          onDirtyChange,
          snapEnabled: false,
        }),
      { initialProps: "edit-subdivision" }
    );
    const shown = () => {
      const drawn = fake.sources.get("editor-vedit-polygon")!.data as {
        features: { geometry: Area }[];
      };
      return drawn.features[0]!.geometry;
    };
    /** Takes the corner at `from` to `to`; both are as the pointer has them, so past 180° beyond it. */
    const grab = (from: Position, to: Position) => {
      const rings = partsOf(shown()).flat();
      const ringIndex = rings.findIndex((r) => r.some(([x, y]) => x === from[0] && y === from[1]));
      const vertexIndex = rings[ringIndex]!.findIndex(([x, y]) => x === from[0] && y === from[1]);
      const pointer = (at: Position) => ({
        point: { x: at[0]! * 10, y: -at[1]! * 10 },
        lngLat: { lng: at[0]!, lat: at[1]! },
        originalEvent: { button: 0 },
        preventDefault: jest.fn(),
      });
      act(() => {
        fake.emit("mousedown:editor-vedit-vertices-layer", {
          ...pointer(from),
          features: [
            {
              properties: { ringIndex, vertexIndex },
              geometry: { type: "Point", coordinates: from },
            },
          ],
        });
        fake.emit("mousemove", pointer(to));
      });
    };
    const send = (event: Event) => act(() => void window.dispatchEvent(event));
    const drag = (from: Position, to: Position) => {
      grab(from, to);
      send(new MouseEvent("mouseup"));
    };
    const save = async () => {
      await act(async () => result.current.finishVertexEdit());
      return extents(onGeometryUpdate.mock.calls[0]![1] as Area);
    };
    /** Whether leaving now would warn about unsaved changes. */
    const unsaved = () => onDirtyChange.mock.calls.at(-1)?.[0] ?? false;
    /** Whether the edit has ended: the stored region is shown again. */
    const left = () =>
      jest.mocked(fake.map.setFilter).mock.calls.some(([, filter]) => filter === null);
    return {
      shown,
      grab,
      send,
      drag,
      save,
      result,
      unmount,
      rerender,
      onGeometryUpdate,
      unsaved,
      left,
    };
  };

  it.each(FORMS)("opens it with its own ground, %s", (_form, region) => {
    expect(extents(reshape(region).shown())).toEqual(WHOLE);
  });

  it("leaves a region cut from border to border as it is stored, and saves nothing unchanged", async () => {
    // The coast has more points than the region's straight side, a little of which reaches past it
    const nation = area([[0, 0], [10, 0], [10, 10], [5, 9], [0, 10], [0.01, 5], [0, 0]]); // prettier-ignore
    const region = area([[0, 10], [0, 0], [2, 0], [5, 9], [0, 10]]); // prettier-ignore
    const { shown, result, onGeometryUpdate } = reshape(region, nation);
    expect(shown()).toEqual(region);
    act(() => result.current.handleSave());
    act(() => result.current.finishVertexEdit());
    expect(onGeometryUpdate).not.toHaveBeenCalled();
    const again = reshape(region, nation);
    again.drag([2, 0], [3, 0]);
    expect(await again.save()).toEqual([[0, 0, 5, 10]]);
  });

  /** A region beside another in a plain nation; dragging a corner they share moves both. */
  const pair = () => {
    const tools = reshape(area(box(2, 2, 4, 4)), area(box(0, 0, 10, 10)), area(box(4, 2, 6, 4)));
    const press = (button: "handleSave" | "finishVertexEdit") =>
      act(async () => tools.result.current[button]());
    return { ...tools, press };
  };

  it.each(["handleSave", "finishVertexEdit"] as const)(
    "sends the region and its moved neighbour again after a save that failed (%s)",
    async (button) => {
      const { drag, press, unsaved, left, onGeometryUpdate } = pair();
      onGeometryUpdate.mockResolvedValueOnce(false);
      drag([4, 2], [5, 2]);
      await press(button);
      expect(unsaved()).toBe(true);
      expect(left()).toBe(false);

      await press(button);
      const [failed, second] = onGeometryUpdate.mock.calls;
      expect(second).toEqual(failed);
      expect(second![2]!.map((n) => n.id)).toEqual(["beside"]);
      expect(unsaved()).toBe(false);
      expect(left()).toBe(button === "finishVertexEdit");

      await press(button);
      expect(onGeometryUpdate).toHaveBeenCalledTimes(2);
    }
  );

  /** Answers the next save by hand. */
  const heldSave = (onGeometryUpdate: ReturnType<typeof pair>["onGeometryUpdate"]) => {
    let settle = (_saved: boolean) => {};
    onGeometryUpdate.mockReturnValueOnce(new Promise<boolean>((resolve) => (settle = resolve)));
    return (saved: boolean) => act(async () => settle(saved));
  };

  it("keeps what is moved while a save is on its way, and sends it before Done leaves", async () => {
    const { drag, press, unsaved, left, onGeometryUpdate } = pair();
    const answer = heldSave(onGeometryUpdate);
    drag([2, 4], [2, 5]);
    await press("handleSave");
    drag([4, 2], [5, 2]);
    await press("handleSave");
    await press("finishVertexEdit");
    expect(onGeometryUpdate).toHaveBeenCalledTimes(1);

    await answer(true);
    expect(onGeometryUpdate).toHaveBeenCalledTimes(2);
    expect(extents(onGeometryUpdate.mock.calls[1]![1] as Area)).toEqual([[2, 2, 5, 5]]);
    expect(onGeometryUpdate.mock.calls[1]![2]).toHaveLength(1);
    expect([unsaved(), left()]).toEqual([false, true]);
  });

  it("leaves the unsaved warning alone when a save answers after the map is gone", async () => {
    const { drag, press, unmount, unsaved, onGeometryUpdate } = pair();
    const answer = heldSave(onGeometryUpdate);
    drag([4, 2], [5, 2]);
    await press("handleSave");
    unmount();
    await answer(true);
    // By now the warning may stand for the edit on the map that took this one's place
    expect(unsaved()).toBe(true);
  });

  it.each([true, false])(
    "says which button is saving until the answer (saved: %s)",
    async (saved) => {
      const { drag, press, result, onGeometryUpdate } = pair();
      const answer = heldSave(onGeometryUpdate);
      expect(result.current.saving).toBeNull();
      drag([4, 2], [5, 2]);
      await press("handleSave");
      expect(result.current.saving).toBe("save");
      await press("finishVertexEdit");
      expect(result.current.saving).toBe("done");
      await answer(saved);
      expect(result.current.saving).toBeNull();
      expect(result.current.isVertexEditing).toBe(!saved);
    }
  );

  it("can be left while a save never answers, and then no longer says it is saving", async () => {
    const { drag, press, result, rerender, left, onGeometryUpdate } = pair();
    heldSave(onGeometryUpdate);
    drag([4, 2], [5, 2]);
    await press("handleSave");
    rerender("view");
    expect(left()).toBe(true);
    expect([result.current.isVertexEditing, result.current.saving]).toEqual([false, null]);
  });

  it.each([
    ["Escape", () => new KeyboardEvent("keydown", { key: "Escape" })],
    ["lost focus", () => new Event("blur")],
  ])("is as unsaved after a drag stopped by %s as before it", async (_by, stop) => {
    const { grab, send, drag, press, unsaved, shown, onGeometryUpdate } = pair();
    const dragAndStop = async (from: Position, to: Position) => {
      grab(from, to);
      await act(async () => new Promise<number>((drawn) => requestAnimationFrame(drawn)));
      expect(shown()).not.toEqual(before);
      send(stop());
    };
    let before = shown();
    await dragAndStop([4, 2], [5, 2]);
    expect(shown()).toEqual(before);
    expect(unsaved()).toBe(false);
    await press("handleSave");
    expect(onGeometryUpdate).not.toHaveBeenCalled();

    drag([4, 2], [5, 2]);
    before = shown();
    await dragAndStop([2, 4], [2, 5]);
    expect(shown()).toEqual(before);
    expect(unsaved()).toBe(true);
  });

  it("moves a corner on the far side where it is dragged, and saves the region whole", async () => {
    const { drag, save } = reshape(FORMS[0]![1]);
    drag([-178, 2], [-175, 2]);
    drag([-178, 4], [-175, 4]);
    expect(await save()).toEqual([
      [-180, 2, -175, 4],
      [178, 2, 180, 4],
    ]);
  });

  it("lets a region be dragged on past 180°", async () => {
    const { drag, save } = reshape(area(box(176, 2, 178, 4)));
    drag([178, 2], [182, 2]);
    drag([178, 4], [182, 4]);
    expect(await save()).toEqual([
      [-180, 2, -178, 4],
      [176, 2, 180, 4],
    ]);
  });

  it("holds a corner at the nation's border, on the side it is dragged to", async () => {
    const { drag, save } = reshape(area(box(176, 2, 178, 4)));
    drag([178, 2], [195, 2]);
    drag([178, 4], [195, 4]);
    expect(await save()).toEqual([
      [-180, 2, -170, 4],
      [176, 2, 180, 4],
    ]);
  });
});

describe("the server's cut of a region across 180°", () => {
  /** The shape PostGIS is asked to cut, and the query it is asked with. */
  const askedFor = async (region: Area) => {
    const asked: { sql: string; shape: Area }[] = [];
    const db = {
      $queryRawUnsafe: (sql: string, _country?: string, shape?: string) => {
        if (shape) asked.push({ sql, shape: JSON.parse(shape) });
        return Promise.resolve([{ clipped: shape }]);
      },
    };
    resetPostGISCache();
    await clipAndValidatePolygon(db as unknown as PrismaClient, "c1", region);
    return asked[0]!;
  };
  afterAll(resetPostGISCache);

  it.each(FORMS)("reads it in two pieces, %s", async (_form, region) => {
    expect(extents((await askedFor(region)).shape)).toEqual(WHOLE);
  });

  it("reads a region that doesn't cross as it was sent", async () => {
    const region = area(box(12, 2, 14, 4));
    expect((await askedFor(region)).shape).toEqual(region);
  });

  it("cuts it with the nation's border split at 180° too", async () => {
    expect(COUNTRY_BORDER_SQL).toContain(unwrappedGeom("ml"));
    expect((await askedFor(NATION)).sql).toContain(COUNTRY_BORDER_SQL);
  });
});
